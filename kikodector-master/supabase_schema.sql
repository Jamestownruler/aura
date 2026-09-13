CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'students'
  ) THEN
    CREATE TABLE public.students (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      lrn TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      gender TEXT NOT NULL,
      photo_filename TEXT,
      face_embedding REAL[] DEFAULT '{}'::REAL[],
      palm_template REAL[],
      palm_quality TEXT,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  ELSE
    ALTER TABLE public.students ADD COLUMN IF NOT EXISTS id UUID;
    ALTER TABLE public.students ADD COLUMN IF NOT EXISTS lrn TEXT;
    ALTER TABLE public.students ADD COLUMN IF NOT EXISTS name TEXT;
    ALTER TABLE public.students ADD COLUMN IF NOT EXISTS gender TEXT;
    ALTER TABLE public.students ADD COLUMN IF NOT EXISTS face_embedding REAL[];
    ALTER TABLE public.students ADD COLUMN IF NOT EXISTS palm_template REAL[];
    ALTER TABLE public.students ADD COLUMN IF NOT EXISTS palm_quality TEXT;
    ALTER TABLE public.students ADD COLUMN IF NOT EXISTS photo_filename TEXT;
    ALTER TABLE public.students ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
    ALTER TABLE public.students ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
    ALTER TABLE public.students ALTER COLUMN id SET DEFAULT gen_random_uuid();

    UPDATE public.students SET id = gen_random_uuid() WHERE id IS NULL;
    ALTER TABLE public.students ALTER COLUMN id SET NOT NULL;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = 'students_pkey'
    ) THEN
      ALTER TABLE public.students ADD PRIMARY KEY (id);
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'students' AND indexname = 'idx_students_lrn'
    ) THEN
      CREATE UNIQUE INDEX idx_students_lrn ON public.students(lrn);
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'students' AND indexname = 'idx_students_id'
    ) THEN
      CREATE UNIQUE INDEX idx_students_id ON public.students(id);
    END IF;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'sf2_attendance'
  ) THEN
    CREATE TABLE public.sf2_attendance (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      student_lrn TEXT NOT NULL,
      status TEXT NOT NULL,
      attendance_timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      method TEXT,
      confidence DOUBLE PRECISION,
      device TEXT,
      metadata JSONB DEFAULT '{}'::JSONB,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  ELSE
    ALTER TABLE public.sf2_attendance ADD COLUMN IF NOT EXISTS student_lrn TEXT;
    ALTER TABLE public.sf2_attendance ADD COLUMN IF NOT EXISTS status TEXT;
    ALTER TABLE public.sf2_attendance ADD COLUMN IF NOT EXISTS attendance_timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
    ALTER TABLE public.sf2_attendance ADD COLUMN IF NOT EXISTS method TEXT;
    ALTER TABLE public.sf2_attendance ADD COLUMN IF NOT EXISTS confidence DOUBLE PRECISION;
    ALTER TABLE public.sf2_attendance ADD COLUMN IF NOT EXISTS device TEXT;
    ALTER TABLE public.sf2_attendance ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::JSONB;
    ALTER TABLE public.sf2_attendance ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'palm_templates'
  ) THEN
    CREATE TABLE public.palm_templates (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      student_id UUID NOT NULL,
      ratios FLOAT8[] NOT NULL,
      enrollment_date TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      quality_score FLOAT8 NOT NULL,
      quality_status TEXT NOT NULL,
      image_size JSONB,
      template_index INT DEFAULT 0,
      last_matched TIMESTAMP WITH TIME ZONE,
      match_count INT DEFAULT 0,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  ELSE
    ALTER TABLE public.palm_templates ADD COLUMN IF NOT EXISTS student_id UUID;
    ALTER TABLE public.palm_templates ADD COLUMN IF NOT EXISTS ratios FLOAT8[];
    ALTER TABLE public.palm_templates ADD COLUMN IF NOT EXISTS enrollment_date TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
    ALTER TABLE public.palm_templates ADD COLUMN IF NOT EXISTS quality_score FLOAT8;
    ALTER TABLE public.palm_templates ADD COLUMN IF NOT EXISTS quality_status TEXT;
    ALTER TABLE public.palm_templates ADD COLUMN IF NOT EXISTS image_size JSONB;
    ALTER TABLE public.palm_templates ADD COLUMN IF NOT EXISTS template_index INT DEFAULT 0;
    ALTER TABLE public.palm_templates ADD COLUMN IF NOT EXISTS last_matched TIMESTAMP WITH TIME ZONE;
    ALTER TABLE public.palm_templates ADD COLUMN IF NOT EXISTS match_count INT DEFAULT 0;
    ALTER TABLE public.palm_templates ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
    ALTER TABLE public.palm_templates ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'palm_attendance'
  ) THEN
    CREATE TABLE public.palm_attendance (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      student_id UUID NOT NULL,
      template_id UUID REFERENCES public.palm_templates(id) ON DELETE SET NULL,
      match_confidence FLOAT8,
      matched BOOLEAN DEFAULT FALSE,
      attempted_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  ELSE
    ALTER TABLE public.palm_attendance ADD COLUMN IF NOT EXISTS student_id UUID;
    ALTER TABLE public.palm_attendance ADD COLUMN IF NOT EXISTS template_id UUID;
    ALTER TABLE public.palm_attendance ADD COLUMN IF NOT EXISTS match_confidence FLOAT8;
    ALTER TABLE public.palm_attendance ADD COLUMN IF NOT EXISTS matched BOOLEAN DEFAULT FALSE;
    ALTER TABLE public.palm_attendance ADD COLUMN IF NOT EXISTS attempted_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
    ALTER TABLE public.palm_attendance ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'palm_templates_student_id_fkey'
  ) THEN
    ALTER TABLE public.palm_templates
      ADD CONSTRAINT palm_templates_student_id_fkey
      FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'palm_attendance_student_id_fkey'
  ) THEN
    ALTER TABLE public.palm_attendance
      ADD CONSTRAINT palm_attendance_student_id_fkey
      FOREIGN KEY (student_id) REFERENCES public.students(id) ON DELETE CASCADE;
  END IF;
END $$;

ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sf2_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.palm_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.palm_attendance ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read access to students" ON public.students;
CREATE POLICY "Allow public read access to students" ON public.students FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Allow public write access to students" ON public.students;
CREATE POLICY "Allow public write access to students" ON public.students FOR INSERT TO public WITH CHECK (true);
DROP POLICY IF EXISTS "Allow public update access to students" ON public.students;
CREATE POLICY "Allow public update access to students" ON public.students FOR UPDATE TO public USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public read access to attendance" ON public.sf2_attendance;
CREATE POLICY "Allow public read access to attendance" ON public.sf2_attendance FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Allow public write access to attendance" ON public.sf2_attendance;
CREATE POLICY "Allow public write access to attendance" ON public.sf2_attendance FOR INSERT TO public WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public read access to palm templates" ON public.palm_templates;
CREATE POLICY "Allow public read access to palm templates" ON public.palm_templates FOR SELECT TO public USING (true);
DROP POLICY IF EXISTS "Allow public write access to palm templates" ON public.palm_templates;
CREATE POLICY "Allow public write access to palm templates" ON public.palm_templates FOR INSERT TO public WITH CHECK (true);

DROP POLICY IF EXISTS "Allow public read access to palm attendance" ON public.palm_attendance;
CREATE POLICY "Allow public read access to palm attendance" ON public.palm_attendance FOR SELECT TO public USING (true);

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
    RETURN jsonb_build_object(
      'success', true,
      'existing', true,
      'message', 'Attendance already recorded for this student today'
    );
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

  RETURN jsonb_build_object(
    'success', true,
    'existing', false,
    'record', inserted_row
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object(
      'success', false,
      'existing', false,
      'error', SQLERRM
    );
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
    FROM public.students AS s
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

