# BodyPlay

Camera body-tracking kids' games for [Jogos TV](https://github.com/daguiam/tvgames),
played on a TV from an iPhone (Safari, mirrored over HDMI). The body is the only
interface: players join by stepping into view and choose menu buttons by
holding a hand over them. Pose tracking runs on the device with the
self-hosted MediaPipe Pose Landmarker; no camera frames are stored or sent.

Mounted in Jogos TV as a git submodule at `app/games/bodyplay`.

## Layout

```text
shared/
├── body/bodytrack.js       # Camera (front/back/ultra-wide) + 1–6 person pose tracking, player colours, blob avatars
├── body/hoverbuttons.js    # Hand-dwell menu buttons and flat icons
└── vendor/mediapipe-1.5.0/ # @mediapipe/tasks-vision 1.5.0 bundle + wasm, pose_landmarker_full and _lite models (Apache-2.0)
shared/audio/sfx.js         # Procedural Web Audio SFX and music (BodyPlayAudio)
index.html, picker.js       # Body-controlled game picker (hand dwell or tap), logo.svg for the Jogos TV card
bubblepop/                  # Bubble Pop: catch falling fruit and stars, bat bouncy balloons
freezedance/                # Freeze Dance: dance while the music plays, freeze when it stops
copyshape/                  # Copy the Shape: match the pose on screen
walldodge/                  # Wall Dodge: fit head and hands through the holes of an incoming wall
monsters/                   # Mirror Monsters: monster avatars, catch stars, roar with both hands up
jumprace/                   # Jump Race: jump in place to move your runner to the flag
```

## Run locally

Serve the Jogos TV `app/` folder (`python3 -m http.server 8000 --directory app`)
and open `games/bodyplay/bubblepop/index.html`. Camera access needs HTTPS or
`localhost`. `?demo=N` replaces the camera with N synthetic players (`?demo=1` makes
the mouse a hand); `?scale=` sets the body size factor; `?cam=front|back|wide` picks the camera.

## Privacy and security

- Each game page sets a Content-Security-Policy that only allows its own origin
  (`connect-src 'self'`), which also blocks the MediaPipe library's usage-stats
  upload to Google.
- No images, landmarks or faces are stored; only the camera choice is kept in
  `localStorage`.
