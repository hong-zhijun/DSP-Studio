-- Migration 002: Reset player saves for DSP-Studio V3 (Endgame & Upgrade Chain)
-- Clears legacy V1/V2 factory save snapshots so all players start cleanly on the
-- V3 32-tech endgame progression while preserving user accounts (`users`) and
-- active login sessions (`sessions`).

DELETE FROM user_saves;
