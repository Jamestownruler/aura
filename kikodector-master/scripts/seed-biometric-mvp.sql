CREATE TABLE IF NOT EXISTS public.students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lrn TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  gender TEXT,
  face_embedding REAL[] DEFAULT '{}'::REAL[],
  palm_template REAL[] DEFAULT '{}'::REAL[],
  palm_quality TEXT,
  photo_filename TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sf2_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_lrn TEXT NOT NULL,
  status TEXT NOT NULL,
  attendance_timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  method TEXT,
  confidence DOUBLE PRECISION,
  device TEXT,
  metadata JSONB DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.palm_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  ratios FLOAT8[] NOT NULL,
  enrollment_date TIMESTAMPTZ NOT NULL DEFAULT now(),
  quality_score FLOAT8,
  quality_status TEXT,
  image_size JSONB,
  template_index INT DEFAULT 0,
  last_matched TIMESTAMPTZ,
  match_count INT DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.palm_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  template_id UUID REFERENCES public.palm_templates(id) ON DELETE SET NULL,
  match_confidence FLOAT8,
  matched BOOLEAN DEFAULT FALSE,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.record_attendance(
  p_lrn text,
  p_method text DEFAULT 'manual',
  p_confidence double precision DEFAULT 0,
  p_device text DEFAULT 'unknown',
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_status text DEFAULT 'ON TIME',
  p_timestamp timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  existing_id uuid;
  inserted_row jsonb;
BEGIN
  SELECT id INTO existing_id
  FROM public.sf2_attendance
  WHERE student_lrn = p_lrn
    AND attendance_timestamp >= date_trunc('day', p_timestamp)
    AND attendance_timestamp < date_trunc('day', p_timestamp) + interval '1 day';

  IF FOUND THEN
    RETURN jsonb_build_object('success', true, 'existing', true, 'message', 'Attendance already recorded for this student today');
  END IF;

  INSERT INTO public.sf2_attendance (
    student_lrn,
    status,
    attendance_timestamp,
    method,
    confidence,
    device,
    metadata
  )
  VALUES (
    p_lrn,
    p_status,
    p_timestamp,
    p_method,
    p_confidence,
    p_device,
    COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING jsonb_build_object(
    'id', id,
    'student_lrn', student_lrn,
    'status', status,
    'attendance_timestamp', attendance_timestamp,
    'method', method,
    'confidence', confidence,
    'device', device,
    'metadata', metadata
  ) INTO inserted_row;

  RETURN jsonb_build_object('success', true, 'existing', false, 'record', inserted_row);
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'existing', false, 'error', SQLERRM);
END;
$$;

CREATE OR REPLACE FUNCTION public.match_face(
  query_embedding real[],
  match_threshold double precision DEFAULT 0.5,
  match_count integer DEFAULT 1
)
RETURNS TABLE (
  id uuid,
  lrn text,
  name text,
  distance double precision,
  similarity double precision
)
LANGUAGE sql
AS $$
  WITH ranked_matches AS (
    SELECT
      s.id,
      s.lrn,
      s.name,
      sqrt(sum(power((s.face_embedding[idx] - query_embedding[idx])::double precision, 2))) AS distance
    FROM public.students s
    CROSS JOIN LATERAL generate_subscripts(s.face_embedding, 1) AS idx
    WHERE s.face_embedding IS NOT NULL
      AND array_length(s.face_embedding, 1) = array_length(query_embedding, 1)
    GROUP BY s.id, s.lrn, s.name
  )
  SELECT
    id,
    lrn,
    name,
    distance,
    (1.0 - (distance / GREATEST(array_length(query_embedding, 1), 1)))::double precision AS similarity
  FROM ranked_matches
  WHERE distance <= COALESCE(match_threshold, 0.5)
  ORDER BY distance ASC
  LIMIT COALESCE(match_count, 1);
$$;
