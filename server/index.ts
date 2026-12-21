import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const app = express();

// Allow the Vite frontend (localhost:5173) to call the API (localhost:3001).
// Socket.IO has its own CORS setting below; this middleware is for normal fetch() requests.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-File-Name');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json());
const uploadDir = path.resolve('uploads');
const subtitleDir = path.resolve('subtitles');
await mkdir(uploadDir, { recursive: true });
await mkdir(subtitleDir, { recursive: true });
app.post('/api/media', express.raw({ type: 'application/octet-stream', limit: '2gb' }), async (req, res) => {
  try {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'The uploaded movie is empty.' });
    const original = String(req.headers['x-file-name'] || 'movie.mp4').split(/[\\/]/).pop() || 'movie.mp4';
    const ext = path.extname(original).toLowerCase();
    if (!['.mp4', '.webm', '.ogg', '.ogv', '.mov', '.m4v'].includes(ext)) return res.status(415).json({ error: 'Use an MP4, WebM, OGG, MOV or M4V movie file.' });
    const id = randomBytes(12).toString('hex');
    const filename = `${id}${ext}`;
    await writeFile(path.join(uploadDir, filename), req.body);
    res.status(201).json({ url: `/media/${filename}`, size: req.body.length });
  } catch { res.status(500).json({ error: 'Movie upload failed. Check available disk space and try again.' }); }
});
app.use('/media', express.static(uploadDir, { fallthrough: false, maxAge: '1h' }));
app.post('/api/subtitles', express.raw({ type: 'application/octet-stream', limit: '10mb' }), async (req, res) => {
  try {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'The subtitle file is empty.' });
    const original = String(req.headers['x-file-name'] || 'subtitles.vtt').split(/[\\/]/).pop() || 'subtitles.vtt';
    if (path.extname(original).toLowerCase() !== '.vtt') return res.status(415).json({ error: 'Only WebVTT (.vtt) subtitle files are supported.' });
    const contents = req.body.toString('utf8');
    if (!contents.trimStart().startsWith('WEBVTT')) return res.status(415).json({ error: 'This file is not a valid WebVTT subtitle file.' });
    const filename = `${randomBytes(12).toString('hex')}.vtt`;
    await writeFile(path.join(subtitleDir, filename), contents, 'utf8');
    res.status(201).json({ url: `/subtitles/${filename}` });
  } catch {
    res.status(500).json({ error: 'Subtitle upload failed. Check server storage and try again.' });
  }
});
app.use('/subtitles', express.static(subtitleDir, { fallthrough: false, maxAge: '1h', setHeaders: res => res.setHeader('Content-Type', 'text/vtt; charset=utf-8') }));
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*' } });

type Person = { id: string; name: string };
type ChatMessage = { id: string; name: string; message: string; time: number };
type Reaction = { id: string; name: string; emoji: string; time: number };
type PlayerSettings = { volume: number; speed: number; subtitleUrl: string; subtitleLanguage: string };
type Room = { id: string; hostId: string; people: Map<string, Person>; callReady: Set<string>; messages: ChatMessage[]; videoUrl: string; playing: boolean; position: number; updatedAt: number; settings: PlayerSettings; locked: boolean };
const rooms = new Map<string, Room>();
const roomCode = () => randomBytes(4).toString('hex').slice(0, 6).toUpperCase();

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.post('/api/rooms', (_req, res) => {
  let id = roomCode();
  while (rooms.has(id)) id = roomCode();
  const room: Room = { id, hostId: '', people: new Map(), callReady: new Set(), messages: [], videoUrl: '', playing: false, position: 0, updatedAt: Date.now(), settings: { volume: 1, speed: 1, subtitleUrl: '', subtitleLanguage: 'en' }, locked: false };
  rooms.set(id, room);
  res.status(201).json({ roomId: id, inviteUrl: `/room/${id}` });
});
app.get('/api/rooms/:id', (req, res) => {
  const room = rooms.get(req.params.id.toUpperCase());
  if (!room) return res.status(404).json({ error: 'Room not found. Check the code or create a new room.' });
  res.json({ roomId: room.id, participants: [...room.people.values()], messages: room.messages, hostId: room.hostId, videoUrl: room.videoUrl, playing: room.playing, position: room.position, updatedAt: room.updatedAt, settings: room.settings, locked: room.locked });
});

io.on('connection', socket => {
  // WebRTC signaling only: media travels directly between browsers, not through this server.
  socket.on('call:ready', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    if (!room || !room.people.has(socket.id)) return;
    for (const readyId of room.callReady) socket.emit('call:ready', { from: readyId });
    room.callReady.add(socket.id);
    io.to(room.id).emit('room:presence', { id: socket.id, inCall: true });
    socket.to(room.id).emit('call:ready', { from: socket.id });
  });
  socket.on('call:leave', ({ roomId }: { roomId: string }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    if (!room) return;
    room.callReady.delete(socket.id);
    io.to(room.id).emit('room:presence', { id: socket.id, inCall: false });
    socket.to(room.id).emit('call:left', { from: socket.id });
  });
  socket.on('screen:announce', ({ roomId, streamId, active }: { roomId: string; streamId: string; active: boolean }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    if (!room || !room.people.has(socket.id) || room.hostId !== socket.id) return;
    socket.to(room.id).emit('screen:announce', { from: socket.id, streamId: String(streamId), active: !!active });
  });
  socket.on('screen:signal', ({ roomId, to, signal }: { roomId: string; to: string; signal: unknown }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    // Only the host may initiate a screen-share offer; guests may send answers/candidates back to the host.
    if (!room || !room.people.has(socket.id) || !room.people.has(String(to))) return;
    if (socket.id !== room.hostId && (String(to) !== room.hostId || (signal as any)?.description?.type === 'offer')) return;
    io.to(String(to)).emit('screen:signal', { from: socket.id, signal });
  });
  socket.on('call:signal', ({ roomId, to, signal }: { roomId: string; to: string; signal: unknown }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    if (!room || !room.people.has(socket.id) || !room.people.has(String(to))) return;
    io.to(String(to)).emit('call:signal', { from: socket.id, signal });
  });

  socket.on('room:join', ({ roomId, name }: { roomId: string; name: string }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    if (!room) return socket.emit('room:error', 'This room does not exist. Create a room first or check the invitation link.');
    if (room.locked && !room.people.has(socket.id)) return socket.emit('room:error', 'The host has locked this room. Ask them for an invitation.');
    if (room.people.size >= 10 && !room.people.has(socket.id)) return socket.emit('room:error', 'This room is full (10 people maximum).');
    const person = { id: socket.id, name: String(name || 'Guest').slice(0, 24) };
    room.people.set(socket.id, person);
    if (!room.hostId) room.hostId = socket.id;
    socket.join(room.id);
    socket.emit('room:joined', { roomId: room.id, participants: [...room.people.values()], messages: room.messages, hostId: room.hostId, videoUrl: room.videoUrl, playing: room.playing, position: room.position, updatedAt: room.updatedAt, settings: room.settings, locked: room.locked, inCallIds: [...room.callReady] });
    io.to(room.id).emit('room:participants', [...room.people.values()]);
    io.to(room.id).emit('chat:message', { id: `system-${Date.now()}`, name: 'Afterglow', message: `${person.name} joined the cinema.`, time: Date.now(), system: true });
  });
  socket.on('room:lock', ({ roomId, locked }: { roomId: string; locked: boolean }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    if (!room || room.hostId !== socket.id) return;
    room.locked = !!locked;
    io.to(room.id).emit('room:settings', { locked: room.locked });
    io.to(room.id).emit('chat:message', { id: `system-${Date.now()}`, name: 'Afterglow', message: room.locked ? 'The host locked the room.' : 'The room is open to invited friends.', time: Date.now(), system: true });
  });
  socket.on('room:kick', ({ roomId, targetId }: { roomId: string; targetId: string }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    if (!room || room.hostId !== socket.id || !room.people.has(targetId) || targetId === socket.id) return;
    const person = room.people.get(targetId)!;
    io.to(targetId).emit('room:removed', 'The host removed you from this room.');
    const target = io.sockets.sockets.get(targetId);
    target?.disconnect(true);
    room.people.delete(targetId); room.callReady.delete(targetId);
    io.to(room.id).emit('room:presence', { id: targetId, inCall: false });
    io.to(room.id).emit('room:participants', [...room.people.values()]);
    io.to(room.id).emit('chat:message', { id: `system-${Date.now()}`, name: 'Afterglow', message: `${person.name} was removed by the host.`, time: Date.now(), system: true });
  });
  socket.on('room:transfer-host', ({ roomId, targetId }: { roomId: string; targetId: string }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    if (!room || room.hostId !== socket.id || !room.people.has(targetId)) return;
    room.hostId = targetId;
    io.to(room.id).emit('room:host', { hostId: targetId });
    io.to(room.id).emit('chat:message', { id: `system-${Date.now()}`, name: 'Afterglow', message: `${room.people.get(targetId)?.name || 'A participant'} is now the host.`, time: Date.now(), system: true });
  });
  socket.on('reaction:send', ({ roomId, emoji }: { roomId: string; emoji: string }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    const person = room?.people.get(socket.id);
    const allowed = ['❤️', '😂', '👏', '🔥', '😮', '🍿'];
    if (!room || !person || !allowed.includes(emoji)) return;
    io.to(room.id).emit('reaction:show', { id: `${socket.id}-${Date.now()}`, name: person.name, emoji, time: Date.now() });
  });
  socket.on('chat:send', ({ roomId, message }: { roomId: string; message: string }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    const person = room?.people.get(socket.id);
    const clean = String(message || '').trim().slice(0, 500);
    if (!room || !person || !clean) return;
    const item = { id: `${socket.id}-${Date.now()}`, name: person.name, message: clean, time: Date.now() };
    room.messages.push(item); if (room.messages.length > 100) room.messages.shift();
    io.to(room.id).emit('chat:message', item);
  });
  socket.on('player:settings', ({ roomId, settings }: { roomId: string; settings: { volume?: number; speed?: number; subtitleUrl?: string; subtitleLanguage?: string } }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    if (!room || room.hostId !== socket.id) return;
    room.settings = {
      volume: Math.max(0, Math.min(1, Number(settings.volume ?? room.settings.volume))),
      speed: Math.max(0.25, Math.min(2, Number(settings.speed ?? room.settings.speed))),
      subtitleUrl: String(settings.subtitleUrl ?? room.settings.subtitleUrl).slice(0, 2000),
      subtitleLanguage: String(settings.subtitleLanguage ?? room.settings.subtitleLanguage).slice(0, 12)
    };
    io.to(room.id).emit('player:settings', room.settings);
  });
  socket.on('playback:update', ({ roomId, playing, position, videoUrl }: { roomId: string; playing: boolean; position: number; videoUrl?: string }) => {
    const room = rooms.get(String(roomId).toUpperCase());
    if (!room || room.hostId !== socket.id) return;
    room.playing = !!playing; room.position = Math.max(0, Number(position) || 0); if (videoUrl !== undefined) room.videoUrl = String(videoUrl); room.updatedAt = Date.now();
    socket.to(room.id).emit('playback:state', { playing: room.playing, position: room.position, videoUrl: room.videoUrl, updatedAt: room.updatedAt });
  });
  socket.on('disconnect', () => {
    for (const room of rooms.values()) {
      const person = room.people.get(socket.id);
      if (!person) continue;
      const wasHost = room.hostId === socket.id;
      room.people.delete(socket.id);
      room.callReady.delete(socket.id);
      if (wasHost) room.hostId = room.people.keys().next().value || '';
      io.to(room.id).emit('room:participants', [...room.people.values()]);
      io.to(room.id).emit('room:presence', { id: socket.id, inCall: false });
      if (wasHost) io.to(room.id).emit('room:host', { hostId: room.hostId });
      io.to(room.id).emit('chat:message', { id: `system-${Date.now()}`, name: 'Afterglow', message: `${person.name} left the cinema.`, time: Date.now(), system: true });
      if (room.people.size === 0) rooms.delete(room.id);
    }
  });
});

// Serve the production frontend built by Vite
const distDir = path.resolve('dist');

app.use(express.static(distDir));

// React frontend routes, including /room/:id
app.get(/.*/, (_req, res) => {
  res.sendFile(path.join(distDir, 'index.html'));
});

const port = Number(process.env.PORT || 3001);

httpServer.listen(port, () => {
  console.log(`Afterglow server listening on port ${port}`);
});
