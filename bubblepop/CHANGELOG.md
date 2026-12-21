# Changelog — Bubble Pop (`app/games/bubblepop`)

All notable changes to **Bubble Pop** are documented here.

## [0.1.0] - 2026-12-21
- First playable version: 1–4 players tracked by the phone camera (self-hosted MediaPipe Pose Landmarker, on-device only), each with their own colour; bubbles are popped with hands, feet or head; 60 s rounds, golden star bubbles worth 3, results with a crown and team total.
- Body-only interface: players join by stepping into view; menus are chosen by holding a hand over a big button (Jogar, Câmara, Sair, Outra vez, Menu).
- Camera choice by body menu: Frontal, Traseira or Grande angular (back ultra-wide), saved between sessions; `?cam=front|back|wide` and `?demo=1` (synthetic players + mouse hand) URL options.
- Flat, playful visuals; procedural Web Audio sounds and music; screen kept awake while playing.
