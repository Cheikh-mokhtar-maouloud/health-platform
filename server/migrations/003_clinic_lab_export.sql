-- المرحلة الثالثة: المواعيد، المختبر، تنزيل الملف، توفر الدواء

-- أوقات الاستقبال. 0 = الأحد
CREATE TABLE doctor_hours (
  membership_id uuid NOT NULL REFERENCES memberships(id),
  weekday       int NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  opens         text NOT NULL CHECK (opens ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  closes        text NOT NULL CHECK (closes ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  slot_minutes  int NOT NULL CHECK (slot_minutes BETWEEN 10 AND 120),
  PRIMARY KEY (membership_id, weekday),
  CHECK (opens < closes)
);
CREATE TABLE doctor_leaves (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL REFERENCES memberships(id),
  from_date     date NOT NULL,
  to_date       date NOT NULL,
  CHECK (from_date <= to_date)
);
CREATE INDEX leaves_member ON doctor_leaves (membership_id, to_date);

CREATE TABLE appointments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL REFERENCES memberships(id),
  patient_id    uuid NOT NULL REFERENCES patients(id),
  date          date NOT NULL,
  time          text CHECK (time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  queue_no      int,                     -- لمن يأتي بلا موعد
  status        text NOT NULL CHECK (status IN ('pending','confirmed','arrived','done','cancelled','no_show')),
  created_by    uuid NOT NULL REFERENCES users(id),
  reminded_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((time IS NULL) <> (queue_no IS NULL))
);
-- الوقت الواحد لا يُحجز مرتين، مهما تزامنت الطلبات
CREATE UNIQUE INDEX one_booking_per_slot ON appointments (membership_id, date, time) WHERE status <> 'cancelled' AND time IS NOT NULL;
CREATE UNIQUE INDEX one_queue_number ON appointments (membership_id, date, queue_no) WHERE queue_no IS NOT NULL;
CREATE UNIQUE INDEX one_visit_a_day ON appointments (membership_id, date, patient_id) WHERE status IN ('pending','confirmed','arrived');
CREATE INDEX appointments_patient ON appointments (patient_id, date DESC);

CREATE TABLE lab_orders (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number         text NOT NULL UNIQUE,
  patient_id     uuid NOT NULL REFERENCES patients(id),
  membership_id  uuid NOT NULL REFERENCES memberships(id),
  status         text NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered','received','sent')),
  lab_membership uuid REFERENCES memberships(id),
  received_at    timestamptz,
  sent_at        timestamptz,
  seen_at        timestamptz,
  doctor_note    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'ordered' OR lab_membership IS NOT NULL)
);
CREATE INDEX lab_orders_patient ON lab_orders (patient_id, created_at DESC);
CREATE INDEX lab_orders_doctor ON lab_orders (membership_id, created_at DESC);
CREATE INDEX lab_orders_lab ON lab_orders (lab_membership, received_at DESC);

CREATE TABLE lab_tests (
  id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES lab_orders(id),
  position int NOT NULL,
  name     text NOT NULL,
  unit     text NOT NULL DEFAULT '',
  UNIQUE (order_id, position)
);
-- كل نتيجة سطر جديد: الأول هو الأصل وما بعده تصحيح له سبب
CREATE TABLE lab_results (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id       uuid NOT NULL REFERENCES lab_tests(id),
  value         text NOT NULL,
  reason        text,
  membership_id uuid NOT NULL REFERENCES memberships(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lab_results_test ON lab_results (test_id, created_at);
CREATE TABLE lab_files (
  id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES lab_orders(id),
  name     text NOT NULL,
  sealed   bytea NOT NULL                -- PDF مشفّر بمفتاح DATA_KEY
);

-- رمز يؤكد تنزيل الملف أو مشاركته
CREATE TABLE export_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  patient_id  uuid NOT NULL REFERENCES patients(id),
  code_hash   bytea NOT NULL,
  attempts    int NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX export_codes_user ON export_codes (user_id, created_at DESC);
CREATE TABLE share_links (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id),
  token_hash bytea NOT NULL UNIQUE,
  created_by uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL,
  closed_at  timestamptz,
  views      int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pharmacy_stock (
  facility_id uuid NOT NULL REFERENCES facilities(id),
  drug_key    text NOT NULL,
  drug        text NOT NULL,
  state       text NOT NULL CHECK (state IN ('available','low','out')),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (facility_id, drug_key)
);

-- رسائل إلى كاتب الوصفة: لم يوجد الدواء، أو يلزم فتح حصة مبكرة
CREATE TABLE doctor_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id uuid NOT NULL REFERENCES prescriptions(id),
  kind            text NOT NULL CHECK (kind IN ('not_found','early')),
  note            text NOT NULL DEFAULT '',
  created_by      uuid NOT NULL REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  handled_at      timestamptz
);
CREATE UNIQUE INDEX one_open_request ON doctor_requests (prescription_id, kind) WHERE handled_at IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lab_tests','lab_results','lab_files'] LOOP
    EXECUTE format('CREATE TRIGGER no_change BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t);
    EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()', t);
  END LOOP;
END $$;
