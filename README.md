# Afterglow Cinema — Iteration 4

A private watch-party app for up to 10 friends. This iteration adds social room features on top of the Iteration 3 cinema layout.

## Included
- Large cinema workspace, right-side chat, centred webcam dock, and cinema fullscreen from Iteration 3.
- Local movie upload, direct MP4/WebM URLs, YouTube, screen sharing, synced playback, host controls, speed, volume and WebVTT subtitles.
- Live room participant list with voice/video presence.
- Host moderation: transfer host, remove a participant, and lock/unlock the room to prevent new joins.
- Quick reactions (heart, laugh, clap, fire, surprise, popcorn) shown to everyone in the room.
- Chat timestamps and clearer sender metadata.
- Connection state indicator with reconnecting feedback.
- Existing pre-join display-name screen and warm dark typography retained.

## Run locally
1. Extract this ZIP.
2. Open the project folder containing `package.json` in VS Code.
3. Run `npm install`.
4. Run `npm run dev`.
5. Open the Vite URL shown in the terminal. The backend runs on port 3001.

## Iteration 4 test checklist
- Create a room and join from a second browser.
- Send chat messages and check timestamps on both browsers.
- Send each reaction and confirm it appears for everyone.
- Join voice & video and check the participant presence label changes.
- As host, transfer host to another participant and verify host controls move.
- As host, lock the room; test that a new browser cannot join. Unlock and try again.
- Remove a guest and confirm they are returned to the home screen.
- Disconnect/reconnect a browser and observe the connection status and participant list.
- Re-test local movie, YouTube, MP4/WebM, screen share, seek, subtitles, fullscreen, and centred webcams.

## Notes
- Browser media calls still use peer-to-peer WebRTC with a public STUN server. Some networks may require a TURN relay; a paid relay is not bundled or required by this iteration.
- The app is an in-memory room server. Restarting the backend clears active rooms.
- Host removal is room-level moderation, not an account ban; someone with the invite link may rejoin unless the room is locked.

## Final iteration — polish and performance
- Shortened interaction transitions and standardized easing for a more responsive feel.
- Added restrained message-arrival motion and smooth chat auto-scroll.
- Improved keyboard focus visibility and reduced-motion support.
- Added responsive participant wrapping on narrow screens while preserving centred alignment.
- Reduced initial video buffering pressure by using metadata preload.
- Added containment to the cinema player and participant tiles to limit unnecessary paint work.

### Final verification checklist
- Test host and guest in separate browsers.
- Test local upload, direct MP4/WebM, YouTube and movie screen share.
- Test seek, play/pause, subtitles, speed and personal volume.
- Test chat auto-scroll, reactions, room lock, host transfer and participant removal.
- Test voice/video, camera-off fallback tiles and reconnect behaviour.
- Test normal and fullscreen layouts at desktop and mobile widths.
