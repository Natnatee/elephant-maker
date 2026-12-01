-- Only the designated authenticated user may delete gallery artworks.
CREATE POLICY "Allow designated user delete pixel_arts"
ON public.pixel_arts
FOR DELETE
TO authenticated
USING ((SELECT auth.uid()) = '51f75622-698e-4158-90f7-dc863f790962'::uuid);
