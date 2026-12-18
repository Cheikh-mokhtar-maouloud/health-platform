-- المرحلة الأولى: المستخدمون، المنشآت، العضويات، هوية المرضى، الدخول، سجل المراقبة

CREATE TABLE users (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone             text NOT NULL UNIQUE CHECK (phone ~ '^\+[0-9]{8,15}$'),
  full_name         text,
  totp_secret       bytea,              -- مشفّر بمفتاح DATA_KEY
  totp_confirmed_at timestamptz,
  totp_last_step    bigint NOT NULL DEFAULT 0,
  totp_fails        int NOT NULL DEFAULT 0,
  totp_locked_until timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE facilities (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type       text NOT NULL CHECK (type IN ('clinic','pharmacy','lab')),
  name       text NOT NULL,
  area       text NOT NULL,
  license_no text NOT NULL,
  status     text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);
-- الترخيص الواحد لا يُفعَّل إلا مرة واحدة، ولا يستطيع طلب معلّق أن يحجز ترخيص غيره
CREATE UNIQUE INDEX facilities_active_license ON facilities (type, license_no) WHERE status = 'active';

-- العضوية تربط الشخص بدوره في منشأة. قد يكون للطبيب أكثر من عيادة.
CREATE TABLE memberships (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id),
  facility_id  uuid REFERENCES facilities(id),
  role         text NOT NULL CHECK (role IN ('admin','doctor','secretary','pharmacist','lab_tech')),
  display_name text NOT NULL,
  license_no   text,
  specialty    text,
  is_owner     boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','rejected','suspended')),
  admin_blocked boolean NOT NULL DEFAULT false, -- أوقفته الإدارة، فلا تعيده المنشأة
  reviewed_by  uuid REFERENCES users(id),
  reviewed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((role = 'admin') = (facility_id IS NULL)),
  CHECK (role IN ('admin','secretary') OR license_no IS NOT NULL),
  UNIQUE NULLS NOT DISTINCT (user_id, facility_id, role)
);
CREATE INDEX memberships_facility ON memberships (facility_id);
CREATE INDEX memberships_pending ON memberships (created_at) WHERE status = 'pending';

CREATE TABLE patients (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  health_no  text NOT NULL UNIQUE,
  full_name  text NOT NULL,
  birth_date date NOT NULL,
  sex        text NOT NULL CHECK (sex IN ('female','male')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- الحساب العائلي: من يدير ملف هذا المريض
CREATE TABLE patient_guardians (
  patient_id uuid NOT NULL REFERENCES patients(id),
  user_id    uuid NOT NULL REFERENCES users(id),
  relation   text NOT NULL CHECK (relation IN ('self','child','parent','spouse','other')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (patient_id, user_id)
);
CREATE UNIQUE INDEX one_self_per_user ON patient_guardians (user_id) WHERE relation = 'self';

CREATE TABLE otp_challenges (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone       text NOT NULL,
  code_hash   bytea NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_phone ON otp_challenges (phone, created_at DESC);

CREATE TABLE sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id),
  token_hash bytea NOT NULL UNIQUE,     -- لا يُخزَّن الرمز نفسه أبدًا
  strong_until timestamptz,             -- تحقق ثانٍ صالح حتى هذا الوقت
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE audit_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at            timestamptz NOT NULL DEFAULT now(),
  actor_id      uuid,
  membership_id uuid,
  action        text NOT NULL,
  target_type   text,
  target_id     uuid,
  detail        jsonb NOT NULL DEFAULT '{}',
  ip            text
);
CREATE INDEX audit_target ON audit_log (target_type, target_id, id DESC);

CREATE FUNCTION audit_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END $$;
CREATE TRIGGER audit_no_change BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_is_append_only();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_is_append_only();
