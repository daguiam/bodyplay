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
bubblepop/                  # Bubble Pop game (index.html, style.css, js/, logo.svg, CHANGELOG.md)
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
