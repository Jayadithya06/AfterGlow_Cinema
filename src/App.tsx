import { useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { Clapperboard, Copy, Link2, MessageCircle, Plus, Send, Users, Radio, Play, Pause, SkipBack, SkipForward, Maximize, Mic, MicOff, Video as VideoIcon, VideoOff, PhoneOff, Volume2, VolumeX, Captions, Minimize2, Users as UsersIcon, Eye, EyeOff } from 'lucide-react';

type Person = { id: string; name: string };
type Reaction = { id: string; name: string; emoji: string; time: number };
type Message = { id: string; name: string; message: string; time: number; system?: boolean };
type PlaybackState = { playing: boolean; position: number; videoUrl: string; updatedAt: number };
type PlayerSettings = { volume: number; speed: number; subtitleUrl: string; subtitleLanguage: string };
type Snapshot = { roomId: string; participants: Person[]; messages: Message[]; hostId: string; videoUrl: string; playing: boolean; position: number; updatedAt?: number; settings?: PlayerSettings; locked?: boolean; inCallIds?: string[] };
const API = import.meta.env.DEV
  ? `${window.location.protocol}//${window.location.hostname}:3001`
  : window.location.origin;

export default function App() {
  const [path, setPath] = useState(window.location.pathname);
  const [name, setName] = useState(() => { try { return localStorage.getItem('afterglow-display-name') || ''; } catch { return ''; } });
  const [hasJoinedRoom, setHasJoinedRoom] = useState(false);
  const [roomId, setRoomId] = useState('');
  const [participants, setParticipants] = useState<Person[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const [chatText, setChatText] = useState('');
  const [roomLocked, setRoomLocked] = useState(false);
  const [inCallIds, setInCallIds] = useState<string[]>([]);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const [connectionState, setConnectionState] = useState<'connecting' | 'connected' | 'reconnecting' | 'disconnected'>('connecting');
  const [showPeople, setShowPeople] = useState(true);
  const [videoUrl, setVideoUrl] = useState('');
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [seekDraft, setSeekDraft] = useState(0);
  const [seeking, setSeeking] = useState(false);
  const seekActiveRef = useRef(false);
  const [hostId, setHostId] = useState('');
  const [myId, setMyId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sourceInput, setSourceInput] = useState('');
  const [uploading, setUploading] = useState(false);
  // Volume is intentionally local to each viewer; playback speed stays synchronized.
  const [volume, setVolume] = useState(1);
  const lastVolumeRef = useRef(1);
  const [speed, setSpeed] = useState(1);
  const [subtitlesOn, setSubtitlesOn] = useState(true);
  const [subtitleUrl, setSubtitleUrl] = useState('');
  const [subtitleLanguage, setSubtitleLanguage] = useState('en');
  const [subtitleUploading, setSubtitleUploading] = useState(false);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [remoteScreen, setRemoteScreen] = useState<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenStreamIdRef = useRef('');
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenPeersRef = useRef<Record<string, RTCPeerConnection>>({});
  const pendingScreenIceRef = useRef<Record<string, RTCIceCandidateInit[]>>({});
  const movieFileRef = useRef<HTMLInputElement | null>(null);
  const subtitleFileRef = useRef<HTMLInputElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const youtubeTimeRef = useRef(0);
  const youtubeDurationRef = useRef(0);
  const youtubeLastBroadcastRef = useRef({ position: -1, playing: false });
  const [playbackStatus, setPlaybackStatus] = useState('Waiting for a video');
  const [guestReady, setGuestReady] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [facesVisible, setFacesVisible] = useState(true);
  const [cinemaControlsVisible, setCinemaControlsVisible] = useState(true);
  const [cinemaFullscreen, setCinemaFullscreen] = useState(false);
  const cinemaControlsTimerRef = useRef<number | null>(null);
  const [callError, setCallError] = useState('');
  const peersRef = useRef<Record<string, RTCPeerConnection>>({});
  const pendingIceRef = useRef<Record<string, RTCIceCandidateInit[]>>({});
  const localStreamRef = useRef<MediaStream | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerRef = useRef<HTMLDivElement | null>(null);
  const pendingPlaybackRef = useRef<PlaybackState | null>(null);
  const lastPlaybackRef = useRef<PlaybackState | null>(null);
  const applyingRemoteRef = useRef(false);
  const guestReadyRef = useRef(false);
  const isHost = !!myId && hostId === myId;
  const inRoom = /^\/room\/[A-Z0-9]+$/i.test(path);

  const sendSignal = (to: string, signal: unknown) => socketRef.current?.emit('call:signal', { roomId, to, signal });
  const closePeer = (peerId: string) => {
    peersRef.current[peerId]?.close(); delete peersRef.current[peerId];
    delete pendingIceRef.current[peerId];
    setRemoteStreams(prev => { const next = { ...prev }; delete next[peerId]; return next; });
  };
  const makePeer = (peerId: string) => {
    if (peersRef.current[peerId]) return peersRef.current[peerId];
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    peersRef.current[peerId] = pc;
    localStreamRef.current?.getTracks().forEach(track => pc.addTrack(track, localStreamRef.current!));
    screenStreamRef.current?.getTracks().forEach(track => pc.addTrack(track, screenStreamRef.current!));
    pc.onicecandidate = event => { if (event.candidate) sendSignal(peerId, { type: 'candidate', candidate: event.candidate }); };
    pc.ontrack = event => { const stream = event.streams[0]; if (!stream) return; if (stream.id === screenStreamIdRef.current) setRemoteScreen(stream); else setRemoteStreams(prev => ({ ...prev, [peerId]: stream })); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') closePeer(peerId); };
    return pc;
  };
  const startCall = async () => {
    if (localStreamRef.current) return; setCallError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCallError('Camera access needs a secure page. Open the site using localhost or HTTPS.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      localStreamRef.current = stream; setLocalStream(stream); socketRef.current?.emit('call:ready', { roomId });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') setCallError('Permission denied. Click the site icon beside the address bar, set Camera and Microphone to Allow, then reload this page.');
      else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') setCallError('No camera or microphone was found. Check that your devices are connected.');
      else if (name === 'NotReadableError' || name === 'TrackStartError') setCallError('Your camera or microphone is busy in another app or browser tab. Close other apps using it and try again.');
      else if (name === 'OverconstrainedError') setCallError('The selected camera or microphone is unavailable. Check your browser device settings.');
      else setCallError(`Could not start camera and microphone${name ? ` (${name})` : ''}. Check browser permissions and device access.`);
    }
  };
  const leaveCall = () => {
    stopScreenShare();
    socketRef.current?.emit('call:leave', { roomId });
    Object.keys(peersRef.current).forEach(closePeer);
    localStreamRef.current?.getTracks().forEach(track => track.stop()); localStreamRef.current = null;
    setLocalStream(null); setRemoteStreams({}); setMicOn(true); setCameraOn(true);
  };
  const toggleMic = () => { const next = !micOn; setMicOn(next); localStreamRef.current?.getAudioTracks().forEach(track => { track.enabled = next; }); };
  const toggleCamera = () => { const next = !cameraOn; setCameraOn(next); localStreamRef.current?.getVideoTracks().forEach(track => { track.enabled = next; }); };

  const makeScreenPeer = (peerId: string) => {
    if (screenPeersRef.current[peerId]) return screenPeersRef.current[peerId];
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    screenPeersRef.current[peerId] = pc;
    screenStreamRef.current?.getTracks().forEach(track => pc.addTrack(track, screenStreamRef.current!));
    pc.onicecandidate = event => { if (event.candidate) socketRef.current?.emit('screen:signal', { roomId, to: peerId, signal: { type: 'candidate', candidate: event.candidate } }); };
    pc.ontrack = event => {
      const stream = event.streams[0];
      if (stream) setRemoteScreen(stream);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        pc.close(); delete screenPeersRef.current[peerId];
      }
    };
    return pc;
  };
  const startScreenShare = async () => {
    if (!isHost) return;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 24, max: 30 } }, audio: true });
      screenStreamRef.current = stream; setScreenStream(stream);
      stream.getVideoTracks()[0]?.addEventListener('ended', () => { void stopScreenShare(); }, { once: true });
      socketRef.current?.emit('screen:announce', { roomId, streamId: stream.id, active: true });
      for (const person of participants.filter(p => p.id !== myId)) {
        const pc = makeScreenPeer(person.id);
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socketRef.current?.emit('screen:signal', { roomId, to: person.id, signal: { type: 'description', description: pc.localDescription } });
        } catch {
          setCallError(`Screen sharing could not connect to ${person.name}.`);
        }
      }
    } catch (err) {
      if (!(err instanceof DOMException) || err.name !== 'NotAllowedError') setError('Could not start screen sharing. Check browser permissions and try again.');
    }
  };
  const stopScreenShare = async () => {
    const stream = screenStreamRef.current;
    if (!stream) return;
    screenStreamRef.current = null; setScreenStream(null); setRemoteScreen(null);
    stream.getTracks().forEach(track => track.stop());
    socketRef.current?.emit('screen:announce', { roomId, streamId: stream.id, active: false });
    Object.values(screenPeersRef.current).forEach(pc => pc.close());
    screenPeersRef.current = {}; pendingScreenIceRef.current = {};
  };
  const isYouTube = videoUrl.startsWith('youtube:');
  const embedUrl = isYouTube ? videoUrl.slice(8).replace(/([?&])controls=\d/, `$1controls=${isHost ? 1 : 0}`).replace(/([?&])disablekb=\d/, `$1disablekb=${isHost ? 0 : 1}`) : '';
  const youtubeCommand = (func: string, args: unknown[] = []) => {
    const target = iframeRef.current?.contentWindow;
    if (target) target.postMessage(JSON.stringify({ event: 'command', func, args }), 'https://www.youtube-nocookie.com');
  };
  const youtubeId = (raw: string) => { try { const u = new URL(raw); if (u.hostname.includes('youtu.be')) return u.pathname.slice(1).split('/')[0]; if (u.hostname.includes('youtube.com')) return u.searchParams.get('v') || u.pathname.split('/').filter(Boolean).pop() || ''; } catch {} return ''; };
  const loadVideo = () => {
    const raw = sourceInput.trim();
    if (!raw) { setError('Paste a YouTube link or a direct MP4/WebM video URL.'); return; }
    try {
      const parsed = new URL(raw);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error();
      const id = youtubeId(raw);
      const isDirect = /\.(mp4|webm|ogg|ogv|mov|m4v)(?:$|[?#])/i.test(parsed.pathname + parsed.search);
      if (!id && !isDirect) {
        setError('This is a movie webpage, not a direct video link. Afterglow cannot extract a video from that site. Use “Share movie screen” to share the playing tab/window, or provide a direct MP4/WebM URL.');
        return;
      }
      const url = id ? `youtube:https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1&controls=1&disablekb=0&fs=1&rel=0&playsinline=1&iv_load_policy=3&origin=${encodeURIComponent(window.location.origin)}` : raw;
      setError(''); setGuestReady(false); guestReadyRef.current = false;
      sendHostPlayback(false, 0, url); setSourceInput(raw);
    } catch { setError('Please enter a valid YouTube link or direct HTTP/HTTPS video URL.'); }
  };
  const uploadMovie = async (file?: File) => {
    if (!file || !isHost) return;
    setUploading(true); setError('Uploading movie to the room server…');
    try {
      const response = await fetch(`${API}/api/media`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) }, body: file });
      const data = await response.json();
      if (!response.ok || !data.url) throw new Error(data.error || 'Movie upload failed.');
      const url = new URL(data.url, API).toString();
      setSourceInput(file.name); setGuestReady(false); guestReadyRef.current = false;
      sendHostPlayback(false, 0, url); setError('Movie uploaded. Your friends can now watch it.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Movie upload failed.'); }
    finally { setUploading(false); if (movieFileRef.current) movieFileRef.current.value = ''; }
  };
  const uploadSubtitle = async (file?: File) => {
    if (!file || !isHost) return;
    if (!file.name.toLowerCase().endsWith('.vtt')) { setError('Please choose a WebVTT (.vtt) subtitle file.'); return; }
    setSubtitleUploading(true);
    try {
      const response = await fetch(`${API}/api/subtitles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
        body: file
      });
      const data = await response.json();
      if (!response.ok || !data.url) throw new Error(data.error || 'Subtitle upload failed.');
      const url = new URL(data.url, API).toString();
      setSubtitleUrl(url);
      socketRef.current?.emit('player:settings', { roomId, settings: { speed, subtitleUrl: url, subtitleLanguage } });
      setSubtitlesOn(true);
      setError('Subtitle file added for everyone.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Subtitle upload failed.');
    } finally {
      setSubtitleUploading(false);
      if (subtitleFileRef.current) subtitleFileRef.current.value = '';
    }
  };

  useEffect(() => { const onPop = () => setPath(window.location.pathname); window.addEventListener('popstate', onPop); return () => window.removeEventListener('popstate', onPop); }, []);
  useEffect(() => { if (inRoom) setRoomId(path.split('/').pop()!.toUpperCase()); else setHasJoinedRoom(false); }, [path, inRoom]);
  const navigate = (next: string) => {
  window.history.pushState({}, '', next);
  setPath(next);
  setError('');
};

const goBack = () => {
  if (window.history.length > 1) {
    window.history.back();
  } else {
    navigate('/');
  }
};

  const saveDisplayName = (value: string) => {
    const clean = value.trim().slice(0, 24);
    setName(clean);
    try { localStorage.setItem('afterglow-display-name', clean); } catch { /* storage may be unavailable */ }
  };
  const enterRoom = () => {
    const clean = name.trim().slice(0, 24);
    if (!clean) { setError('Please enter the name your friends will see.'); return; }
    saveDisplayName(clean); setError(''); setHasJoinedRoom(true);
  };
  const createRoom = async () => {
    const cleanName = name.trim().slice(0, 24);
    if (!cleanName) { setError('Enter your display name before creating a room.'); return; }
    saveDisplayName(cleanName);
    setBusy(true); setError('');
    try {
      const response = await fetch(`${API}/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      if (!response.ok) throw new Error('Could not create room. Is the backend server running?');
      const data = await response.json();
      if (!data?.roomId) throw new Error('The server did not return a room code.');
      window.location.assign(`/room/${String(data.roomId).toUpperCase()}`);
    } catch (e) { setError(e instanceof Error ? e.message : 'Room creation failed.'); }
    finally { setBusy(false); }
  };
  const joinRoom = (code: string) => { const clean = code.trim().toUpperCase(); if (!clean) return; setHasJoinedRoom(false); setError(''); navigate(`/room/${clean}`); };

  const applyPlayback = (state: PlaybackState) => {
    lastPlaybackRef.current = state;
    setVideoUrl(state.videoUrl);
    setPlaying(state.playing);
    const target = Math.max(0, state.position + (state.playing ? (Date.now() - state.updatedAt) / 1000 : 0));
    setPosition(target);
    pendingPlaybackRef.current = { ...state, position: target };
    const video = videoRef.current;
    if (state.videoUrl.startsWith('youtube:')) {
      const expectedYouTubeTime = Math.max(0, state.position + (state.playing ? (Date.now() - state.updatedAt) / 1000 : 0));
      if (Math.abs(youtubeTimeRef.current - expectedYouTubeTime) > 1.25) {
        youtubeTimeRef.current = expectedYouTubeTime;
        youtubeCommand('seekTo', [expectedYouTubeTime, true]);
      }
      youtubeCommand(state.playing ? 'playVideo' : 'pauseVideo');
    }
    if (video && state.videoUrl && video.readyState >= 1) {
      applyingRemoteRef.current = true;
      if (Math.abs(video.currentTime - target) > 0.7) video.currentTime = target;
      if (state.playing && (isHost || guestReadyRef.current)) {
        void video.play().catch(() => setPlaybackStatus('Tap Enable playback to start watching'));
      } else if (!state.playing) video.pause();
      window.setTimeout(() => { applyingRemoteRef.current = false; }, 300);
    }
    setPlaybackStatus(state.playing ? 'Playback running' : state.videoUrl ? 'Paused for everyone' : 'Waiting for a video');
  };

  useEffect(() => {
    if (!inRoom || !hasJoinedRoom) return;
    const id = path.split('/').pop()!.toUpperCase(); setRoomId(id); setError('');
    const socket = io(API, { transports: ['websocket', 'polling'] }); socketRef.current = socket;
    socket.on('connect', () => { setMyId(socket.id || ''); socket.emit('room:join', { roomId: id, name: name.trim() || 'Guest' }); });
    socket.on('connect', () => setConnectionState('connected'));
    socket.on('disconnect', () => setConnectionState('reconnecting'));
    socket.io.on('reconnect_attempt', () => setConnectionState('reconnecting'));
    socket.io.on('reconnect', () => setConnectionState('connected'));
    socket.on('connect_error', () => { setConnectionState('disconnected'); setError('Cannot connect to the room server. Make sure both frontend and backend are running.'); });
    socket.on('room:error', (msg: string) => setError(msg));
    socket.on('room:removed', (msg: string) => { setError(msg); setHasJoinedRoom(false); navigate('/'); });
    socket.on('room:settings', (settings: { locked: boolean }) => setRoomLocked(!!settings.locked));
    socket.on('room:host', ({ hostId: nextHostId }: { hostId: string }) => setHostId(nextHostId));
    socket.on('room:presence', ({ id: personId, inCall }: { id: string; inCall: boolean }) => setInCallIds(prev => inCall ? [...new Set([...prev, personId])] : prev.filter(id => id !== personId)));
    socket.on('reaction:show', (reaction: Reaction) => { setReactions(prev => [...prev.filter(r => Date.now() - r.time < 2600), reaction].slice(-8)); window.setTimeout(() => setReactions(prev => prev.filter(r => r.id !== reaction.id)), 3000); });
    socket.on('room:joined', (data: Snapshot) => {
      setParticipants(data.participants); setMessages(data.messages); setHostId(data.hostId); setRoomLocked(!!data.locked); setInCallIds(data.inCallIds || []); setConnectionState('connected');
      if (data.settings) { setSpeed(data.settings.speed); setSubtitleUrl(data.settings.subtitleUrl); setSubtitleLanguage(data.settings.subtitleLanguage); setSubtitlesOn(!!data.settings.subtitleUrl); }
      applyPlayback({ videoUrl: data.videoUrl, playing: data.playing, position: data.position, updatedAt: data.updatedAt || Date.now() });
    });
    socket.on('room:participants', (list: Person[]) => {
      setParticipants(list); setInCallIds(prev => prev.filter(id => list.some(person => person.id === id)));
      Object.keys(peersRef.current).forEach(id => { if (!list.some(p => p.id === id)) closePeer(id); });
    });
    socket.on('chat:message', (msg: Message) => setMessages(prev => [...prev, msg]));
    socket.on('playback:state', (data: PlaybackState) => applyPlayback(data));
    socket.on('player:settings', (settings: { volume?: number; speed: number; subtitleUrl: string; subtitleLanguage: string }) => { setSpeed(settings.speed); setSubtitleUrl(settings.subtitleUrl); setSubtitleLanguage(settings.subtitleLanguage); setSubtitlesOn(!!settings.subtitleUrl); });
    socket.on('call:ready', async ({ from }: { from: string }) => {
      if ((!localStreamRef.current && !screenStreamRef.current) || !socket.id || socket.id > from) return;
      const pc = makePeer(from);
      try { const offer = await pc.createOffer(); await pc.setLocalDescription(offer); sendSignal(from, { type: 'description', description: pc.localDescription }); }
      catch { setCallError('Could not connect the call. Try leaving and rejoining the call.'); }
    });
    socket.on('call:left', ({ from }: { from: string }) => closePeer(from));
    socket.on('screen:announce', ({ streamId, active }: { streamId: string; active: boolean }) => { screenStreamIdRef.current = active ? streamId : ''; if (!active) setRemoteScreen(null); });
    socket.on('screen:signal', async ({ from, signal }: { from: string; signal: any }) => {
      try {
        const pc = makeScreenPeer(from);
        if (signal?.type === 'description') {
          await pc.setRemoteDescription(signal.description);
          const queued = pendingScreenIceRef.current[from] || [];
          delete pendingScreenIceRef.current[from];
          for (const candidate of queued) await pc.addIceCandidate(candidate);
          if (signal.description?.type === 'offer') {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socketRef.current?.emit('screen:signal', { roomId, to: from, signal: { type: 'description', description: pc.localDescription } });
          }
        } else if (signal?.type === 'candidate' && signal.candidate) {
          if (pc.remoteDescription) await pc.addIceCandidate(signal.candidate);
          else (pendingScreenIceRef.current[from] ||= []).push(signal.candidate);
        }
      } catch {
        setCallError('The shared screen could not connect. Try stopping and sharing the screen again.');
      }
    });
    socket.on('call:signal', async ({ from, signal }: { from: string; signal: any }) => {
      try {
        const pc = makePeer(from);
        if (signal?.type === 'description') {
          await pc.setRemoteDescription(signal.description);
          const queued = pendingIceRef.current[from] || [];
          delete pendingIceRef.current[from];
          for (const candidate of queued) await pc.addIceCandidate(candidate);
          if (signal.description?.type === 'offer') { const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); sendSignal(from, { type: 'description', description: pc.localDescription }); }
        } else if (signal?.type === 'candidate' && signal.candidate) {
          if (pc.remoteDescription) await pc.addIceCandidate(signal.candidate);
          else (pendingIceRef.current[from] ||= []).push(signal.candidate);
        }
      } catch { setCallError('A call connection could not be established. Check both browsers and try leaving and rejoining the call.'); }
    });
    return () => {
      Object.values(peersRef.current).forEach(pc => pc.close()); peersRef.current = {}; pendingIceRef.current = {};
      Object.values(screenPeersRef.current).forEach(pc => pc.close()); screenPeersRef.current = {}; pendingScreenIceRef.current = {};
      localStreamRef.current?.getTracks().forEach(track => track.stop()); localStreamRef.current = null;
      socket.disconnect(); socketRef.current = null;
    };
  // Room changes are intentionally the only reconnect trigger.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, hasJoinedRoom]);

  useEffect(() => {
    if (videoRef.current) { videoRef.current.volume = volume; videoRef.current.playbackRate = speed; }
    if (isYouTube) { youtubeCommand('setVolume', [Math.round(volume * 100)]); youtubeCommand('setPlaybackRate', [speed]); }
  }, [volume, speed, videoUrl]);

  // Keep the native WebVTT track in sync with the captions toggle.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    for (let i = 0; i < video.textTracks.length; i++) video.textTracks[i].mode = subtitlesOn && !!subtitleUrl ? 'showing' : 'hidden';
  }, [subtitlesOn, subtitleUrl, videoUrl]);

  // Read YouTube's player time/duration so the same host seek bar works for YouTube.
  useEffect(() => {
    if (!isYouTube) return;
    const onMessage = (event: MessageEvent) => {
      if (!['https://www.youtube-nocookie.com', 'https://www.youtube.com'].includes(event.origin)) return;
      let data: any = event.data;
      if (typeof data === 'string') { try { data = JSON.parse(data); } catch { return; } }
      if (data?.event === 'onStateChange' && isHost) {
        const state = Number(data.info);
        if ([0, 1, 2].includes(state) && !seekActiveRef.current) {
          const nextPlaying = state === 1;
          setPlaying(nextPlaying);
          youtubeLastBroadcastRef.current = { position: youtubeTimeRef.current, playing: nextPlaying };
          sendHostPlayback(nextPlaying, youtubeTimeRef.current);
        }
        return;
      }
      if (data?.event !== 'infoDelivery' || !data.info) return;
      const current = Number(data.info.currentTime);
      const total = Number(data.info.duration);
      if (Number.isFinite(current)) {
        youtubeTimeRef.current = current;
        if (!seekActiveRef.current) setPosition(current);
      }
      if (Number.isFinite(total) && total > 0) {
        youtubeDurationRef.current = total;
        setDuration(total);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [isYouTube, isHost, seeking]);

  useEffect(() => {
    if (!isYouTube || !iframeRef.current) return;
    const timer = window.setInterval(() => {
      youtubeCommand('getCurrentTime');
      youtubeCommand('getDuration');
    }, 500);
    return () => window.clearInterval(timer);
  }, [isYouTube, videoUrl]);

  // Gentle rate correction handles small drift; only large drift causes a seek.
  useEffect(() => {
    if (!videoUrl || isHost) return;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const state = lastPlaybackRef.current;
      if (!video || !state || video.readyState < 2 || !guestReadyRef.current) return;
      const expected = Math.max(0, state.position + (state.playing ? (Date.now() - state.updatedAt) / 1000 : 0));
      const drift = expected - video.currentTime;
      if (Math.abs(drift) > 3) {
        applyingRemoteRef.current = true;
        video.currentTime = expected;
        video.playbackRate = speed;
        window.setTimeout(() => { applyingRemoteRef.current = false; }, 350);
      } else if (state.playing && Math.abs(drift) > 0.35) {
        video.playbackRate = speed * (drift > 0 ? 1.06 : 0.94);
      } else {
        video.playbackRate = speed;
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [videoUrl, isHost, speed]);

  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages]);
  const sendChat = (e: React.FormEvent) => { e.preventDefault(); const clean = chatText.trim(); if (!clean) return; socketRef.current?.emit('chat:send', { roomId, message: clean }); setChatText(''); };
  const sendReaction = (emoji: string) => socketRef.current?.emit('reaction:send', { roomId, emoji });
  const toggleRoomLock = () => { const next = !roomLocked; setRoomLocked(next); socketRef.current?.emit('room:lock', { roomId, locked: next }); };
  const removeParticipant = (person: Person) => { if (window.confirm(`Remove ${person.name} from this room?`)) socketRef.current?.emit('room:kick', { roomId, targetId: person.id }); };
  const transferHost = (person: Person) => { if (window.confirm(`Make ${person.name} the host?`)) socketRef.current?.emit('room:transfer-host', { roomId, targetId: person.id }); };
  const sendHostPlayback = (nextPlaying: boolean, nextPosition?: number, nextUrl = videoUrl) => {
    if (!isHost) return;
    const currentPosition = Math.max(0, nextPosition ?? videoRef.current?.currentTime ?? position);
    const state = { roomId, playing: nextPlaying, position: currentPosition, videoUrl: nextUrl };
    setPlaying(nextPlaying); setPosition(currentPosition); setVideoUrl(nextUrl);
    lastPlaybackRef.current = { ...state, updatedAt: Date.now() };
    socketRef.current?.emit('playback:update', state);
    setPlaybackStatus(nextPlaying ? 'Playing in sync' : nextUrl ? 'Paused for everyone' : 'Waiting for a video');
  };
  useEffect(() => {
    if (!isYouTube || !isHost || seeking) return;
    const timer = window.setInterval(() => {
      if (seekActiveRef.current) return;
      const current = youtubeTimeRef.current;
      const previous = youtubeLastBroadcastRef.current;
      // While paused, only broadcast when the host has actually moved the native YouTube seek bar.
      if (playing || Math.abs(current - previous.position) > 0.75 || previous.playing !== playing) {
        youtubeLastBroadcastRef.current = { position: current, playing };
        sendHostPlayback(playing, current);
      }
    }, 750);
    return () => window.clearInterval(timer);
  }, [isYouTube, isHost, playing, videoUrl, seeking]);

  const commitSeek = (value: number) => {
    if (!seekActiveRef.current) return;
    seekActiveRef.current = false;
    setSeeking(false);
    seekPlayer(value);
  };
  const seekPlayer = (value: number) => {
    if (!isHost) return;
    const next = Math.max(0, Math.min(duration || Infinity, value));
    if (isYouTube) {
      youtubeTimeRef.current = next;
      youtubeCommand('seekTo', [next, true]);
      setPosition(next);
      sendHostPlayback(playing, next);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = next;
    setPosition(next);
    sendHostPlayback(!video.paused, next);
  };
  const copyInvite = async () => { await navigator.clipboard.writeText(`${window.location.origin}/room/${roomId}`); setError('Invitation link copied!'); };
  // Apply the room snapshot only once, when a new video has metadata.
  // Do not also run this on `canplay`: that event can fire again after a seek
  // and would re-apply the stale initial position (often zero) on the host.
  const onVideoReady = () => {
    const video = videoRef.current;
    if (!video) return;
    setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    const state = pendingPlaybackRef.current;
    if (!state) return;
    // Consume the snapshot before touching currentTime so later media events
    // cannot apply it a second time.
    pendingPlaybackRef.current = null;
    const target = Math.max(0, state.position + (state.playing ? (Date.now() - state.updatedAt) / 1000 : 0));
    applyingRemoteRef.current = true;
    if (Math.abs(video.currentTime - target) > 0.5) video.currentTime = target;
    if (state.playing && (isHost || guestReadyRef.current)) void video.play().catch(() => setPlaybackStatus('Tap Enable playback to start watching'));
    else video.pause();
    window.setTimeout(() => { applyingRemoteRef.current = false; }, 500);
  };
  const enableGuestPlayback = async () => {
    guestReadyRef.current = true; setGuestReady(true);
    const state = lastPlaybackRef.current;
    if (videoUrl.startsWith('youtube:') && state?.playing) { youtubeCommand('seekTo', [state.position + (Date.now() - state.updatedAt) / 1000, true]); youtubeCommand('playVideo'); return; }
    const video = videoRef.current;
    if (!video || !state) return;
    if (state.playing) {
      const target = Math.max(0, state.position + (Date.now() - state.updatedAt) / 1000);
      if (video.readyState >= 1 && Math.abs(video.currentTime - target) > 0.7) video.currentTime = target;
      try { await video.play(); setPlaybackStatus('Watching in sync'); }
      catch { setPlaybackStatus('Browser could not start playback. Tap the video play icon.'); }
    } else setPlaybackStatus('Ready — waiting for host');
  };
  const toggleHostPlayback = () => { if (isYouTube) { const next = !playing; youtubeCommand(next ? 'playVideo' : 'pauseVideo'); sendHostPlayback(next, youtubeTimeRef.current); return; } const video = videoRef.current; if (!video) return; if (video.paused) { void video.play().then(() => sendHostPlayback(true)).catch(() => setError('This video could not be played in this browser.')); } else { video.pause(); sendHostPlayback(false); } };
  const skip = (seconds: number) => {
    if (!isHost) return;
    const current = isYouTube ? youtubeTimeRef.current : (videoRef.current?.currentTime ?? position);
    seekPlayer(Math.max(0, Math.min(duration || Infinity, current + seconds)));
  };
  const formatTime = (n: number) => `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
  const fullscreen = () => { const el = playerRef.current; if (!el) return; if (document.fullscreenElement) void document.exitFullscreen(); else if (el.requestFullscreen) void el.requestFullscreen(); };
  const revealCinemaControls = () => {
    setCinemaControlsVisible(true);
    if (cinemaControlsTimerRef.current) window.clearTimeout(cinemaControlsTimerRef.current);
    if (document.fullscreenElement) cinemaControlsTimerRef.current = window.setTimeout(() => setCinemaControlsVisible(false), 2800);
  };
  useEffect(() => {
    const onFullscreenChange = () => {
      const active = document.fullscreenElement === playerRef.current;
      setCinemaFullscreen(active);
      setCinemaControlsVisible(true);
      if (cinemaControlsTimerRef.current) window.clearTimeout(cinemaControlsTimerRef.current);
      if (active) cinemaControlsTimerRef.current = window.setTimeout(() => setCinemaControlsVisible(false), 3200);
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (cinemaControlsTimerRef.current) window.clearTimeout(cinemaControlsTimerRef.current);
    };
  }, []);

  if (inRoom && !hasJoinedRoom) return <main className="home prejoin-home">
    <nav className="topbar"><button className="brand" onClick={() => navigate('/')}>
  <Clapperboard size={22}/> AFTERGLOW
</button><span className="nav-note">A little cinema, a lot of togetherness.</span></nav>
    <button className="outline prejoin-back" onClick={() => navigate('/')}>
      ← Back to home
    </button>
    <section className="prejoin-card">
      <span className="eyebrow">YOU'VE BEEN INVITED</span>
      <h1>Before the movie<br/><em>what should we call you?</em></h1>
      <p>Your name will appear in the cinema, chat, and voice & video tiles.</p>
      <label className="prejoin-label">YOUR DISPLAY NAME<input autoFocus value={name} onChange={e => setName(e.target.value.slice(0, 24))} onKeyDown={e => e.key === 'Enter' && enterRoom()} maxLength={24} placeholder="Enter your name" /></label>
      <button className="primary big" onClick={enterRoom}>Enter the cinema <Link2 size={17}/></button>
      {error && <p className="home-error">{error}</p>}
      <span className="prejoin-room">ROOM {roomId}</span>
    </section>
    <footer><span>MADE FOR THE PEOPLE YOU WATCH WITH.</span><span>UP TO 10 PEOPLE · PRIVATE ROOMS</span></footer>
  </main>;

  if (inRoom) return <main className="room-shell">
    <header className="topbar"><button className="brand" onClick={() => navigate('/')}><Clapperboard size={21}/> AFTERGLOW</button><div className="room-code">ROOM {roomId}</div><button className="outline small" onClick={copyInvite}><Copy size={15}/> Copy invite</button></header>
    <div className="room-layout">
      <div className="cinema-workspace" ref={playerRef}>
      <section className="screen-area">
        <div className="room-status-line"><span className={`connection-pill ${connectionState}`}><i/>{connectionState === 'connected' ? 'Connected' : connectionState === 'connecting' ? 'Connecting…' : connectionState === 'reconnecting' ? 'Reconnecting…' : 'Connection lost'}</span><span>{roomLocked ? 'Room locked' : 'Invite link active'}</span></div>
        <div className="reaction-layer" aria-live="polite">{reactions.map(reaction => <span className="floating-reaction" key={reaction.id}>{reaction.emoji}<small>{reaction.name}</small></span>)}</div>
        <div className="screen-heading"><div><span className="eyebrow">YOUR PRIVATE CINEMA</span><h1>The screening room</h1></div><div className="screen-heading-actions"><span className="live"><i/> LIVE ROOM</span><button className="cinema-fullscreen-trigger" type="button" onClick={fullscreen} title="Enter cinema fullscreen"><Maximize size={16}/> <span>Fullscreen</span></button></div></div>
        <div className={`cinema-stage ${cinemaFullscreen && !cinemaControlsVisible ? 'controls-idle' : ''}`} onMouseMove={revealCinemaControls} onTouchStart={revealCinemaControls}>
        <div className="player">
          {remoteScreen || screenStream ? <video className="video" autoPlay playsInline muted={!!screenStream} ref={el => { if (el) { el.srcObject = screenStream || remoteScreen; } }} /> : videoUrl ? <>{isYouTube ? <iframe ref={iframeRef} className="video embed-video" src={embedUrl} title="Shared movie" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen style={{ pointerEvents: isHost ? 'auto' : 'none' }} tabIndex={isHost ? 0 : -1} onLoad={() => {
              iframeRef.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'afterglow-player' }), 'https://www.youtube-nocookie.com');
              youtubeCommand('addEventListener', ['onReady']);
              youtubeCommand('addEventListener', ['onStateChange']);
              youtubeCommand('addEventListener', ['onPlaybackQualityChange']);
              youtubeCommand('setVolume', [Math.round(volume * 100)]);
              youtubeCommand('setPlaybackRate', [speed]);
              youtubeCommand('getDuration');
              youtubeCommand('getCurrentTime');
              if (position > 0) youtubeCommand('seekTo', [position, true]);
              if (playing && (isHost || guestReadyRef.current)) youtubeCommand('playVideo');
            }} /> : <video ref={videoRef} src={videoUrl} crossOrigin="anonymous" playsInline preload="metadata" className="video" onLoadedMetadata={onVideoReady}
              onPlay={() => { if (isHost && !applyingRemoteRef.current) sendHostPlayback(true); }}
              onPause={() => { if (isHost && !applyingRemoteRef.current) sendHostPlayback(false); }}
              onSeeked={() => { if (isHost && !applyingRemoteRef.current) sendHostPlayback(!videoRef.current?.paused, videoRef.current?.currentTime); }}
              onDurationChange={e => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
              onTimeUpdate={() => { const v = videoRef.current; if (v && isHost) setPosition(v.currentTime); }}><track kind="subtitles" src={subtitleUrl || undefined} srcLang={subtitleLanguage} label={subtitleLanguage.toUpperCase()} default={!!subtitleUrl} /></video>}
            {!isHost && !guestReady && <button className="guest-enable" onClick={enableGuestPlayback}><Play size={18} fill="currentColor"/> Enable synced playback</button>}
          </> : <div className="empty-player"><Clapperboard size={42}/><h2>Your screen is waiting</h2><p>{isHost ? 'Upload a movie, paste a YouTube link, or use a direct MP4/WebM video URL below.' : 'The host has not added a video yet.'}</p></div>}
        </div>
        {videoUrl && !screenStream && !remoteScreen && <section className="player-controls" aria-label="Player settings">
          {isHost && !isYouTube && <>
            <div className="control-buttons">
              <button aria-label="Back 10 seconds" title="Back 10 seconds" onClick={() => skip(-10)}><SkipBack size={19}/><small>10</small></button>
              <button className="main-play" aria-label={playing ? 'Pause' : 'Play'} onClick={toggleHostPlayback}>{playing ? <Pause size={21} fill="currentColor"/> : <Play size={21} fill="currentColor"/>}</button>
              <button aria-label="Forward 10 seconds" title="Forward 10 seconds" onClick={() => skip(10)}><SkipForward size={19}/><small>10</small></button>
              <span className="time-label">{formatTime(position)} / {formatTime(duration)}</span>
              <button aria-label="Fullscreen" title="Fullscreen" onClick={fullscreen}>{cinemaFullscreen ? <Minimize2 size={18}/> : <Maximize size={18}/>}</button>
              {cinemaFullscreen && <button aria-label={facesVisible ? 'Hide friends' : 'Show friends'} title={facesVisible ? 'Hide friends' : 'Show friends'} onClick={() => setFacesVisible(v => !v)}>{facesVisible ? <EyeOff size={18}/> : <Eye size={18}/>}</button>}
            </div>
            <input className="seekbar" aria-label="Seek video" type="range" min="0" max={duration || 0} step="0.1" disabled={!duration}
              value={Math.min(seeking ? seekDraft : position, duration || 0)}
              onPointerDown={() => { seekActiveRef.current = true; setSeeking(true); setSeekDraft(position); }}
              onChange={e => { if (!seekActiveRef.current) { seekActiveRef.current = true; setSeeking(true); } setSeekDraft(Number(e.currentTarget.value)); }}
              onPointerUp={e => commitSeek(Number(e.currentTarget.value))}
              onPointerCancel={e => commitSeek(Number(e.currentTarget.value))}
              onKeyDown={() => { if (!seekActiveRef.current) { seekActiveRef.current = true; setSeeking(true); } }}
              onKeyUp={e => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') commitSeek(Number(e.currentTarget.value)); }}
              onBlur={e => { if (seekActiveRef.current) commitSeek(Number(e.currentTarget.value)); }} />
          </>}
          {(!isHost || isYouTube) && <div className="viewer-actions"><span>{isYouTube ? 'Use YouTube controls for playback' : 'Playback is controlled by the host'}</span><button type="button" onClick={fullscreen} aria-label="Fullscreen">{cinemaFullscreen ? <Minimize2 size={17}/> : <Maximize size={17}/>} {cinemaFullscreen ? 'Exit fullscreen' : 'Fullscreen'}</button></div>}
          <div className="player-settings">
            <div className="setting-control volume-control"><span>Volume · only you</span><div className="volume-row">
              <button className="icon-control" type="button" aria-label={volume === 0 ? 'Unmute' : 'Mute'} title={volume === 0 ? 'Unmute' : 'Mute'} onClick={() => { const next = volume > 0 ? 0 : (lastVolumeRef.current || 0.7); if (volume > 0) lastVolumeRef.current = volume; setVolume(next); }}>
                {volume === 0 ? <VolumeX size={17}/> : <Volume2 size={17}/>}
              </button>
              <input aria-label="Local volume" type="range" min="0" max="1" step="0.05" value={volume} onChange={e => { const v = Number(e.target.value); if (v > 0) lastVolumeRef.current = v; setVolume(v); }} />
            </div></div>
            {!isYouTube && <>
              <label className="setting-control speed-control"><span>Playback speed · everyone</span>
                <select disabled={!isHost} value={speed} onChange={e => { const v = Number(e.target.value); setSpeed(v); socketRef.current?.emit('player:settings', { roomId, settings: { speed: v, subtitleUrl, subtitleLanguage } }); if (videoRef.current) videoRef.current.playbackRate = v; }}>
                  <option value="0.5">0.5×</option><option value="0.75">0.75×</option><option value="1">Normal · 1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="1.75">1.75×</option><option value="2">2×</option>
                </select>
              </label>
              <div className="setting-control captions-control"><span>Captions · only you</span>
                <button className={`caption-toggle ${subtitlesOn && subtitleUrl ? 'selected' : ''}`} type="button" disabled={!subtitleUrl} aria-pressed={subtitlesOn && !!subtitleUrl} onClick={() => setSubtitlesOn(v => !v)}><Captions size={16}/>{subtitlesOn && subtitleUrl ? 'On' : 'Off'}</button>
              </div>
              {isHost && <>
                <label className="setting-control language-control"><span>Subtitle language</span>
                  <select value={subtitleLanguage} onChange={e => { const value = e.target.value; setSubtitleLanguage(value); socketRef.current?.emit('player:settings', { roomId, settings: { speed, subtitleUrl, subtitleLanguage: value } }); }}>
                    <option value="en">English</option><option value="hi">Hindi</option><option value="te">Telugu</option><option value="ta">Tamil</option><option value="other">Other</option>
                  </select>
                </label>
                <div className="setting-control subtitle-upload-control"><span>Subtitle file or URL · shared</span>
                  <input className="subtitle-url-input" aria-label="Subtitle WebVTT URL" value={subtitleUrl} onChange={e => setSubtitleUrl(e.target.value)} onBlur={() => { setSubtitlesOn(!!subtitleUrl); socketRef.current?.emit('player:settings', { roomId, settings: { speed, subtitleUrl, subtitleLanguage } }); }} onKeyDown={e => { if (e.key === 'Enter') { e.currentTarget.blur(); } }} placeholder="Paste a .vtt URL" />
                  <input ref={subtitleFileRef} type="file" accept=".vtt,text/vtt" hidden onChange={e => uploadSubtitle(e.target.files?.[0])} />
                  <button className="outline small" type="button" disabled={subtitleUploading} onClick={() => subtitleFileRef.current?.click()}>{subtitleUploading ? 'Uploading…' : 'Upload .vtt'}</button>
                </div>
              </>}
            </>}
          </div>
          {isYouTube && <p className="player-settings-note">Use YouTube's on-player settings for playback speed and captions. Volume is personal to each viewer.</p>}
          {!isYouTube && <p className="player-settings-note">Playback speed and subtitle files are shared by the host. Each viewer controls their own volume and caption visibility.</p>}
        </section>}
        <div className={`cinema-face-dock ${facesVisible ? '' : 'faces-collapsed'}`} aria-label="Friends watching with you">
          <div className="face-dock-heading"><span><UsersIcon size={15}/> Watching together <b>{participants.length}</b></span><button type="button" onClick={() => setFacesVisible(v => !v)} aria-label={facesVisible ? 'Hide participant faces' : 'Show participant faces'}>{facesVisible ? <EyeOff size={16}/> : <Eye size={16}/>}</button></div>
          {facesVisible && <div className="face-dock-list">{participants.map(person => {
            const stream = person.id === myId ? localStream : remoteStreams[person.id];
            const isSelf = person.id === myId;
            return <div className={`face-dock-tile ${stream ? 'has-camera' : ''}`} key={person.id}>
              {stream && (isSelf ? cameraOn : true) ? <video autoPlay playsInline muted={isSelf} ref={el => { if (el && el.srcObject !== stream) el.srcObject = stream; }} /> : <span className="face-dock-avatar">{person.name.slice(0,1).toUpperCase()}</span>}
              <span className="face-dock-name">{person.name}{isSelf ? ' · You' : person.id === hostId ? ' · Host' : ''}</span>
            </div>;
          })}</div>}
        </div>
        </div>
        {isHost && <div className="source-tools">
          <div className="source-row"><input value={sourceInput} onChange={e => setSourceInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && loadVideo()} placeholder="Paste YouTube or direct MP4/WebM video link"/><button className="primary" onClick={loadVideo}>Load link</button></div>
          <div className="source-actions">
            <input ref={movieFileRef} type="file" accept="video/mp4,video/webm,video/ogg,video/quicktime,.m4v" hidden onChange={e => uploadMovie(e.target.files?.[0])}/>
            <button className="outline small" disabled={uploading} onClick={() => movieFileRef.current?.click()}>{uploading ? 'Uploading…' : 'Upload movie from laptop'}</button>
            <button className="outline small" onClick={screenStream ? stopScreenShare : startScreenShare}>{screenStream ? 'Stop movie screen share' : 'Share movie screen'}</button>
          </div>
        </div>}
        <div className="playback-row"><span className="sync-indicator"><Radio size={14}/>{playbackStatus}</span><span>{isHost ? 'Host controls playback for everyone' : 'The host controls playback'}</span></div>
        <p className="notice">Local uploads are served by the room backend. YouTube links and direct video URLs are supported. Movie webpage links are not embedded because that would display the entire website; use screen sharing to show a playing tab/window when the site permits it. Protected/DRM streams cannot be bypassed. Share tab audio when your browser offers it.</p>
        <section className="call-panel">
          <div className="call-heading"><div><span className="eyebrow">STAY TOGETHER</span><h2>Voice & video</h2></div><span className="call-count">{localStream ? Object.keys(remoteStreams).length + 1 : 0} in call · {participants.length} in room</span></div>
          {localStream ? <div className="call-grid">
            <div className="call-tile local-tile"><video autoPlay muted playsInline ref={el => { if (el && localStream && el.srcObject !== localStream) el.srcObject = localStream; }} /><span>{name} · You{isHost ? ' · Host' : ''}</span></div>
            {participants.filter(p => p.id !== myId).map(person => <div className="call-tile" key={person.id}>
              {remoteStreams[person.id] ? <video autoPlay playsInline ref={el => { if (el && el.srcObject !== remoteStreams[person.id]) el.srcObject = remoteStreams[person.id]; }} /> : <div className="call-placeholder">{person.name.slice(0,1).toUpperCase()}</div>}
              <span>{person.name}</span>
            </div>)}
          </div> : <p className="call-intro">Turn on your camera and microphone to talk with everyone in this room.</p>}
          <div className="call-actions">{!localStream ? <button className="primary" onClick={startCall}><VideoIcon size={16}/> Join voice & video</button> : <>
            <button className="call-control active" onClick={toggleMic}>{micOn ? <Mic size={17}/> : <MicOff size={17}/>} {micOn ? 'Mute' : 'Unmute'}</button>
            <button className="call-control active" onClick={toggleCamera}>{cameraOn ? <VideoIcon size={17}/> : <VideoOff size={17}/>} {cameraOn ? 'Camera on' : 'Camera off'}</button>
            <button className="call-control hangup" onClick={leaveCall}><PhoneOff size={17}/> Leave call</button>
          </>}</div>
          {callError && <p className="call-error">{callError}</p>}
          <p className="call-note">Calls connect directly between browsers. Some networks may block direct connections; a relay server may be needed for those connections.</p>
        </section>
      </section>
      <aside className="side-panel">
        <section className="people-card room-people-card"><div className="panel-title"><h3><Users size={16}/> In this room</h3><button className="text-action" onClick={() => setShowPeople(v => !v)}>{showPeople ? 'Hide' : 'Show'}</button></div>{showPeople && <div className="room-people-list">{participants.map(person => <div className="room-person-row" key={person.id}><span className="avatar">{person.name.slice(0,1).toUpperCase()}</span><span className="room-person-name">{person.name}{person.id === myId ? ' · You' : ''}{person.id === hostId ? ' · Host' : ''}<small>{inCallIds.includes(person.id) ? 'In voice & video' : 'In room · camera off'}</small></span>{isHost && person.id !== myId && <div className="person-actions"><button title="Make host" onClick={() => transferHost(person)}>Make host</button><button title="Remove from room" onClick={() => removeParticipant(person)}>Remove</button></div>}</div>)}</div>}{isHost && <button className="room-lock-button" onClick={toggleRoomLock}>{roomLocked ? 'Unlock room · allow invites' : 'Lock room · stop new joins'}</button>}</section><section className="chat-card"><div className="panel-title"><h3><MessageCircle size={17}/> Room chat</h3><span>{participants.length}/10 here</span></div><div className="reaction-picker" aria-label="Send a reaction">{['❤️','😂','👏','🔥','😮','🍿'].map(emoji => <button type="button" key={emoji} onClick={() => sendReaction(emoji)} aria-label={`Send ${emoji} reaction`}>{emoji}</button>)}</div><div className="messages" aria-live="polite">{messages.map(m => <div className={m.system ? 'message system' : 'message'} key={m.id}><div className="message-meta"><b>{m.name}</b><time>{new Date(m.time).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</time></div><p>{m.message}</p></div>)}<div ref={messagesEndRef} /></div><form className="chat-form" onSubmit={sendChat}><input value={chatText} onChange={e => setChatText(e.target.value)} maxLength={500} placeholder="Say something..."/><button aria-label="Send message"><Send size={17}/></button></form></section>
      </aside>
      </div>
    </div>{error && <div className="toast" onClick={() => setError('')}>{error}</div>}
  </main>;

  return <main className="home"><nav className="topbar"><button className="brand" onClick={() => navigate('/')}>
  <Clapperboard size={22}/> AFTERGLOW
</button><span className="nav-note">A little cinema, a lot of togetherness.</span></nav><section className="hero"><span className="eyebrow">YOUR PRIVATE MOVIE CLUB</span><h1>Some movies are<br/><em>better together.</em></h1><p>Bring your favourite people into one room. Pick a film, settle in, and let the night unfold.</p><div className="home-actions"><button className="primary big" disabled={busy} onClick={createRoom}><Plus size={18}/>{busy ? 'Creating...' : 'Create a room'}</button><div className="join-box"><input value={roomId} onChange={e => setRoomId(e.target.value)} onKeyDown={e => e.key === 'Enter' && joinRoom(roomId)} placeholder="Enter room code"/><button className="outline" onClick={() => joinRoom(roomId)}>Join room <Link2 size={16}/></button></div></div><label className="name-field">YOUR DISPLAY NAME<input value={name} onChange={e => saveDisplayName(e.target.value)} maxLength={24} placeholder="Your name"/></label>{error && <p className="home-error">{error}</p>}</section><footer><span>MADE FOR THE PEOPLE YOU WATCH WITH.</span><span>UP TO 10 PEOPLE · PRIVATE ROOMS</span></footer></main>;
}
