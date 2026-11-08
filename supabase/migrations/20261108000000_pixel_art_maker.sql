-- Migration: Create pixel_arts table for Pixel Art Maker
-- Stores 128x64 monochrome OLED artworks (1024 bytes = 2048 hex characters)
-- Generates sequential 5-digit code starting from 00001 (e.g., 00001, 00002...)

CREATE TABLE IF NOT EXISTS public.pixel_arts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code TEXT GENERATED ALWAYS AS (lpad(id::text, 5, '0')) STORED UNIQUE NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  bitmap_hex TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pixel_arts_bitmap_hex_len CHECK (length(bitmap_hex) = 2048)
);

CREATE INDEX IF NOT EXISTS pixel_arts_code_idx ON public.pixel_arts (code);
CREATE INDEX IF NOT EXISTS pixel_arts_created_at_idx ON public.pixel_arts (created_at DESC);

-- Enable RLS
ALTER TABLE public.pixel_arts ENABLE ROW LEVEL SECURITY;

-- Allow public read (anyone can view / fetch artworks)
CREATE POLICY "Allow public read pixel_arts"
ON public.pixel_arts
FOR SELECT
TO public, anon, authenticated
USING (true);

-- Allow public insert (anyone can save new artworks)
CREATE POLICY "Allow public insert pixel_arts"
ON public.pixel_arts
FOR INSERT
TO public, anon, authenticated
WITH CHECK (
  length(bitmap_hex) = 2048
);

-- Note: No UPDATE or DELETE policy is defined.
-- By RLS default, all updates and deletes are strictly denied for public/anon users.

