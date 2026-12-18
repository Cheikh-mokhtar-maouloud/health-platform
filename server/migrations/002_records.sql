-- المرحلة الثانية: الموافقة، الملف الطبي، الوصفات والحصص

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;

-- إذن فتح الملف: بموافقة المريض، أو فتح طارئ تراجعه الإدارة
CREATE TABLE access_grants (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id      uuid NOT NULL REFERENCES patients(id),
  membership_id   uuid NOT NULL REFERENCES memberships(id),
  kind            text NOT NULL CHECK (kind IN ('consent','emergency')),
  status          text NOT NULL CHECK (status IN ('pending','active','denied','failed','ended')),
  code_hash       bytea,
  code_sealed     bytea,                 -- ليظهر الرمز في تطبيق المريض
  attempts        int NOT NULL DEFAULT 0,
  code_expires_at timestamptz,
  reason          text,
  expires_at      timestamptz,
  review          text CHECK (review IN ('accepted','investigate')),
  reviewed_by     uuid REFERENCES users(id),
  reviewed_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'consent' OR reason IS NOT NULL),
  CHECK (status <> 'active' OR expires_at IS NOT NULL)
);
CREATE UNIQUE INDEX one_pending_request ON access_grants (patient_id, membership_id) WHERE status = 'pending';
CREATE INDEX grants_patient ON access_grants (patient_id, created_at DESC);
CREATE INDEX grants_member ON access_grants (membership_id, created_at DESC);

-- الحساسية والأمراض المزمنة. لا تُحذف، بل تُنهى مع اسم من أنهاها.
CREATE TABLE patient_facts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  kind       text NOT NULL CHECK (kind IN ('allergy','condition')),
  label      text NOT NULL,
  added_by   uuid NOT NULL REFERENCES memberships(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_by   uuid REFERENCES memberships(id),
  ended_at   timestamptz
);
CREATE UNIQUE INDEX one_open_fact ON patient_facts (patient_id, kind, label) WHERE ended_at IS NULL;

CREATE TABLE visits (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id    uuid NOT NULL REFERENCES patients(id),
  membership_id uuid NOT NULL REFERENCES memberships(id),
  diagnosis     text NOT NULL,
  notes         text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX visits_patient ON visits (patient_id, created_at DESC);

CREATE TABLE visit_corrections (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id   uuid NOT NULL REFERENCES visits(id),
  diagnosis  text NOT NULL,
  reason     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX corrections_visit ON visit_corrections (visit_id, created_at);

CREATE TABLE prescriptions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id      uuid NOT NULL REFERENCES patients(id),
  membership_id   uuid NOT NULL REFERENCES memberships(id),
  visit_id        uuid REFERENCES visits(id),
  start_date      date NOT NULL,
  -- حصة واحدة = وصفة عادية؛ أكثر = دواء دائم
  shares          int NOT NULL CHECK (shares BETWEEN 1 AND 12),
  interval_months int NOT NULL DEFAULT 1 CHECK (interval_months BETWEEN 1 AND 3),
  early_days      int NOT NULL DEFAULT 7 CHECK (early_days BETWEEN 0 AND 10),
  valid_days      int NOT NULL CHECK (valid_days BETWEEN 1 AND 365),  -- للوصفة العادية
  review_before   date,
  override_reason text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  stopped_at      timestamptz,
  stopped_by      uuid REFERENCES memberships(id),
  stop_reason     text,
  CHECK (shares = 1 OR review_before IS NOT NULL)
);
CREATE INDEX prescriptions_patient ON prescriptions (patient_id, created_at DESC);

CREATE TABLE prescription_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id uuid NOT NULL REFERENCES prescriptions(id),
  position        int NOT NULL,
  drug            text NOT NULL,
  dose            text NOT NULL,
  quantity        int NOT NULL CHECK (quantity BETWEEN 1 AND 50),   -- علب في كل حصة
  UNIQUE (prescription_id, position)
);

-- الرقم والرمز. نسخة واحدة فقط صالحة لكل وصفة: التطبيق أو الورق.
CREATE TABLE prescription_codes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id uuid NOT NULL REFERENCES prescriptions(id),
  number          text NOT NULL UNIQUE,
  token_hash      bytea NOT NULL UNIQUE,
  token_sealed    bytea NOT NULL,
  channel         text NOT NULL CHECK (channel IN ('app','paper')),
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_active_code ON prescription_codes (prescription_id) WHERE active;

-- فتح حصة قبل موعدها بقرار الطبيب
CREATE TABLE early_releases (
  prescription_id uuid NOT NULL REFERENCES prescriptions(id),
  share_no        int NOT NULL,
  released_on     date NOT NULL,
  membership_id   uuid NOT NULL REFERENCES memberships(id),
  reason          text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (prescription_id, share_no)
);

CREATE TABLE dispensations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id uuid NOT NULL REFERENCES prescriptions(id),
  item_id         uuid NOT NULL REFERENCES prescription_items(id),
  share_no        int NOT NULL,
  quantity        int NOT NULL CHECK (quantity > 0),
  request_id      uuid NOT NULL,          -- يمنع التسجيل مرتين عند إعادة الإرسال
  membership_id   uuid REFERENCES memberships(id),
  pharmacy_name   text NOT NULL,
  pharmacy_phone  text,                   -- للصيدلية غير المسجلة
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (membership_id IS NOT NULL OR pharmacy_phone IS NOT NULL),
  UNIQUE (prescription_id, request_id, item_id)
);

-- رمز يصل إلى المريض عندما تصرف له صيدلية غير مسجلة
CREATE TABLE dispense_codes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id uuid NOT NULL REFERENCES prescriptions(id),
  code_hash       bytea NOT NULL,
  attempts        int NOT NULL DEFAULT 0,
  expires_at      timestamptz NOT NULL,
  consumed_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dispense_codes_rx ON dispense_codes (prescription_id, created_at DESC);

CREATE TABLE share_reminders (
  prescription_id uuid NOT NULL REFERENCES prescriptions(id),
  share_no        int NOT NULL,
  sent_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (prescription_id, share_no)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['visits','visit_corrections','prescription_items','early_releases','dispensations'] LOOP
    EXECUTE format('CREATE TRIGGER no_change BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t);
    EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()', t);
  END LOOP;
END $$;
