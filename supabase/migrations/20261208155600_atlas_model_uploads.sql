-- GLB/glTF snapshots use the existing private bucket and byte allotment.
BEGIN;

UPDATE storage.buckets
  SET allowed_mime_types = allowed_mime_types || ARRAY['model/gltf-binary', 'model/gltf+json']
  WHERE id = 'atlas-user-uploads';

ALTER TABLE atlas_sources.uploads
  DROP CONSTRAINT uploads_content_type_check,
  ADD CONSTRAINT uploads_content_type_check CHECK (content_type IN (
  'image/jpeg', 'image/png', 'image/webp', 'text/plain', 'audio/mpeg',
  'audio/wav', 'audio/flac', 'audio/ogg', 'audio/aac', 'audio/mp4', 'model/gltf-binary', 'model/gltf+json'
)),
  ADD COLUMN model_measurements jsonb,
  ADD CONSTRAINT uploads_model_measurements_check CHECK (
    CASE WHEN content_type IN ('model/gltf-binary', 'model/gltf+json') THEN
      preview_bytes = 0 AND (
        (uploaded_at IS NULL AND model_measurements IS NULL) OR COALESCE(
          jsonb_typeof(model_measurements) = 'object' AND
          model_measurements->>'fileBytes' = original_bytes::text AND
          jsonb_typeof(model_measurements->'triangleCount') = 'number' AND
          jsonb_typeof(model_measurements->'meshInstances') = 'number' AND
          jsonb_typeof(model_measurements->'meshNodeCount') = 'number' AND
          jsonb_typeof(model_measurements->'textures') = 'array' AND
          jsonb_typeof(model_measurements->'editableMaterials') = 'array', false)
      )
    ELSE model_measurements IS NULL END
  );

-- Keep the existing function signature for cached and deployed clients.
CREATE OR REPLACE FUNCTION atlas_sources.reserve_upload(
  p_owner_id text, p_upload_id uuid, p_place_id text, p_source_id text,
  p_filename text, p_content_type text, p_content_sha256 text, p_original_bytes bigint,
  p_preview_bytes bigint DEFAULT 0, p_preview_sha256 text DEFAULT NULL
) RETURNS atlas_sources.uploads
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
DECLARE
  prior atlas_sources.uploads;
  allotment bigint;
  booked numeric;
BEGIN
  IF p_owner_id IS NULL OR length(p_owner_id) NOT BETWEEN 1 AND 128 OR p_upload_id IS NULL
    OR p_place_id IS NULL OR length(p_place_id) NOT BETWEEN 1 AND 256
    OR p_source_id IS NULL OR length(p_source_id) NOT BETWEEN 1 AND 256
    OR p_filename IS NULL OR length(p_filename) NOT BETWEEN 1 AND 180 OR p_filename ~ '[[:cntrl:]]'
    OR p_content_type IS NULL OR p_content_type NOT IN (
      'image/jpeg', 'image/png', 'image/webp', 'text/plain', 'audio/mpeg',
      'audio/wav', 'audio/flac', 'audio/ogg', 'audio/aac', 'audio/mp4',
      'model/gltf-binary', 'model/gltf+json'
    )
    OR p_content_sha256 IS NULL OR p_content_sha256 !~ '^[a-f0-9]{64}$'
    OR p_original_bytes IS NULL OR p_original_bytes NOT BETWEEN 1 AND 16777216
    OR p_preview_bytes IS NULL OR p_preview_bytes NOT BETWEEN 0 AND 524288
    OR (p_preview_bytes = 0 AND p_preview_sha256 IS NOT NULL)
    OR (p_preview_bytes > 0 AND (p_preview_sha256 IS NULL OR p_preview_sha256 !~ '^[a-f0-9]{64}$'
        OR p_content_type NOT IN ('image/jpeg', 'image/png', 'image/webp')))
  THEN
    RAISE EXCEPTION 'UPLOAD_INVALID';
  END IF;

  INSERT INTO atlas_sources.owner_allotments (owner_id, allotment_bytes)
    SELECT p_owner_id, default_allotment_bytes FROM atlas_sources.storage_config WHERE singleton
    ON CONFLICT (owner_id) DO NOTHING;

  -- Every reservation for this owner uses the same lock before looking at
  -- the remaining allotment. The transaction finishes before Storage I/O.
  SELECT allotment_bytes INTO STRICT allotment
    FROM atlas_sources.owner_allotments WHERE owner_id = p_owner_id FOR UPDATE;

  SELECT * INTO prior FROM atlas_sources.uploads WHERE id = p_upload_id;
  IF FOUND THEN
    IF ROW(prior.owner_id, prior.place_id, prior.source_id, prior.filename, prior.content_type,
      prior.content_sha256, prior.original_bytes, prior.preview_bytes, prior.preview_sha256)
      IS DISTINCT FROM ROW(p_owner_id, p_place_id, p_source_id, p_filename, p_content_type,
        p_content_sha256, p_original_bytes, p_preview_bytes, p_preview_sha256)
    THEN
      RAISE EXCEPTION 'UPLOAD_CONFLICT';
    END IF;
    RETURN prior;
  END IF;

  SELECT COALESCE(SUM(original_bytes + preview_bytes), 0) INTO booked
    FROM atlas_sources.uploads WHERE owner_id = p_owner_id AND state <> 'deleted';
  IF booked + p_original_bytes + p_preview_bytes > allotment THEN
    RAISE EXCEPTION 'ALLOTMENT_EXCEEDED';
  END IF;

  INSERT INTO atlas_sources.uploads
    (id, owner_id, place_id, source_id, filename, content_type, content_sha256,
     original_bytes, preview_bytes, preview_sha256)
  VALUES
    (p_upload_id, p_owner_id, p_place_id, p_source_id, p_filename, p_content_type,
     p_content_sha256, p_original_bytes, p_preview_bytes, p_preview_sha256)
  ON CONFLICT (id) DO NOTHING RETURNING * INTO prior;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'UPLOAD_CONFLICT';
  END IF;
  RETURN prior;
END;
$$;

COMMIT;
