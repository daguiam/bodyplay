# Changelog — Bubble Pop (`app/games/bubblepop`)

All notable changes to **Bubble Pop** are documented here.

## [0.6.0] - 2026-12-21
- Calmer play for small kids: far fewer falling objects (about 0.5 to 1.1 per second, capped at 4 plus the number of players), slower floaty fall with a soft sway.
- One balloon (two with 4 or more players), slower and floatier with softer bounces, rare gentle hops and softer kicks.
- Smaller, fewer, slower particles and score texts; no expanding rings; pop sounds limited to about 6 per second.
- Round lasts 75 s.

## [0.5.0] - 2026-12-21
- Falling objects (apple, candy, strawberry, cherries, donut, golden star worth 3) replace the rising bubbles; catch them with head or hands, they splat on the floor otherwise.
- Bouncy balloons jump around on their own, never pop and give 2 points when kicked by a head or hand.
- Lobby button (eye icon, ✓ / ✕ badge) hides the camera image behind the game; saved between sessions (`?bg=0|1`).

## [0.4.0] - 2026-12-21
- Smooth tracking: One Euro filter on every landmark per detection plus per-frame easing, so blobs glide at the display rate instead of jittering.
- Hands are small round blobs again (smaller than the head blob).
- Better person recognition: the full Pose Landmarker model by default (`?model=lite` for the faster one); a pose counts only with a visible face and both shoulders, and joins after 0.3 s in view, so stray detections don't become players.

## [0.3.0] - 2026-12-21
- Head and hands: each player is a head blob with a face plus two open-hand blobs (`BodyTrack.drawHeadBlob`, `drawHandBlobs`, `headPoint`); no body or feet. Head and hands pop bubbles and push balloons; menu buttons are chosen with a hand (so a head does not start a game by accident) or by tap/click.
- Players are matched frame to frame by their face (nose and eyes) so each blob stays with the same person.
- Mirror button in the lobby (✓ / ✕ badge) flips the camera image and poses left-right for any camera; saved between sessions (`?mirror=1|0`).

## [0.2.1] - 2026-12-21
- Menu buttons can also be tapped or clicked (hand-hover still works).

## [0.2.0] - 2026-12-21
- Blob characters: each player is a wobbly flat blob with a face and floating blob hands and feet (`BodyTrack.drawBlob`; `drawSkeleton` kept).
- Up to 6 players (6 colours); bodies drawn at 60 % size (`bodyScale`, `?scale=`) so players move around to reach the whole screen; smaller bubbles spawned spread across the width.
- Balloons: cannot be popped by touch; players bat them around and they pop for 5 points (last toucher) when pushed onto the floor.
- Icon-only, wordless interface: icon buttons, camera badge (☺ / 1× / 0.5×), bouncing hand pointing at play, picture how-to on the countdown, stars and bubble count on results; menu buttons moved to chest height.

## [0.1.0] - 2026-12-21
- First playable version: 1–4 players tracked by the phone camera (self-hosted MediaPipe Pose Landmarker, on-device only), each with their own colour; bubbles are popped with hands, feet or head; 60 s rounds, golden star bubbles worth 3, results with a crown and team total.
- Body-only interface: players join by stepping into view; menus are chosen by holding a hand over a big button (Jogar, Câmara, Sair, Outra vez, Menu).
- Camera choice by body menu: Frontal, Traseira or Grande angular (back ultra-wide), saved between sessions; `?cam=front|back|wide` and `?demo=1` (synthetic players + mouse hand) URL options.
- Flat, playful visuals; procedural Web Audio sounds and music; screen kept awake while playing.
