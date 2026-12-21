# Changelog — Butterfly Rest (`app/games/bodyplay/butterfly`)

All notable changes to **Butterfly Rest** are documented here.

## [0.1.0] - 2026-12-21
- First version: calm stillness game. Butterflies wander a pastel garden; a hand held open and still attracts the nearest free butterfly, which lands on it.
- Keeping the hand still for 3 s after landing befriends the butterfly (+1, glow, chime, it flies to the player's jar); moving too fast startles it away, without penalty.
- Progress ring around the landed butterfly and a stillness glow around still hands; 90 s rounds with results per player.
- Camera image can be hidden with the lobby eye button (`jogostv_bodyplay_camera_bg_v1`, `?bg=0|1`).
- Demo mode (`?demo=N`) holds one simulated hand still for several seconds per cycle to test landings (`?still=0` turns it off).
