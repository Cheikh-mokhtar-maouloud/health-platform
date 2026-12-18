import jsQR from 'jsqr';
import qrcode from 'qrcode-generator';
import { createContext, ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { get } from './api';
import { t } from './i18n';

// ---------- الأيقونات ----------
const ICONS = {
  home: 'M3 11l9-8 9 8v10h-6v-7H9v7H3z', cal: 'M4 6h16v15H4zM4 11h16M8 3v5M16 3v5', pill: 'M10 3h4a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4zM6 12h12',
  lab: 'M9 3h6M10 3v7l-5 9a1.500 1.500 0 0 0 1.300 2h11.400a1.500 1.500 0 0 0 1.300-2l-5-9V3M7.500 15h9', file: 'M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h5',
  search: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM16 16l5 5', clock: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 7v5l3 2', list: 'M4 6h16M4 12h16M4 18h16',
  team: 'M4 5h16v14H4zM8 10h8M8 14h5', scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 12h16', shield: 'M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6zM9 12l2 2 4-4',
  alert: 'M12 4l9 16H3zM12 10v4M12 17v.5', mail: 'M3 6h18v13H3zM3 7l9 7 9-7',
} as const;
export type IconName = keyof typeof ICONS;
export const Icon = ({ n, size = 24 }: { n: IconName; size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" style={{ flex: 'none' }}><path d={ICONS[n]} /></svg>
);

// ---------- عناصر ----------
type BtnProps = { children: ReactNode; onClick?: () => unknown; k?: '' | 'o' | 'd'; s?: boolean; w?: boolean; disabled?: boolean; submit?: boolean };
export const Btn = ({ children, onClick, k = '', s, w, disabled, submit }: BtnProps) => (
  <button type={submit ? 'submit' : 'button'} className={`btn ${k} ${s ? 's' : ''} ${w ? 'w' : ''}`} onClick={onClick} disabled={disabled}>{children}</button>
);
/** ضغطة ثانية للتأكيد على ما لا رجعة فيه */
export function Sure({ children, onClick, s = true, disabled }: { children: ReactNode; onClick: () => unknown; s?: boolean; disabled?: boolean }) {
  const [ask, setAsk] = useState(false);
  useEffect(() => { if (ask) { const x = setTimeout(() => setAsk(false), 5000); return () => clearTimeout(x); } }, [ask]);
  return <Btn k="d" s={s} disabled={disabled} onClick={() => { if (!ask) return setAsk(true); setAsk(false); return onClick(); }}>{ask ? t('اضغط للتأكيد', 'Confirmer ?') : children}</Btn>;
}
type FieldProps = { label: string; value: string; set: (v: string) => void; type?: string; hint?: string; ltr?: boolean; required?: boolean; mode?: 'numeric' | 'tel' | 'text'; max?: number; placeholder?: string; area?: boolean; min?: string; list?: string[]; once?: boolean };
export function Field({ label, value, set, type = 'text', hint, ltr, required, mode, max, placeholder, area, min, list, once }: FieldProps) {
  const id = useId();
  const common = { id, value, required, maxLength: max, placeholder, onChange: (e: { target: { value: string } }) => set(e.target.value) };
  return (
    <label className="f" htmlFor={id}>{label}
      {area ? <textarea rows={3} {...common} /> : <input type={type} dir={ltr ? 'ltr' : undefined} style={ltr ? { textAlign: 'start' } : undefined} inputMode={mode} min={min} list={list && `${id}-l`} autoComplete={once ? 'one-time-code' : 'off'} {...common} />}
      {list && <datalist id={`${id}-l`}>{list.map((x) => <option key={x} value={x} />)}</datalist>}
      {hint && <small style={{ fontWeight: 400 }}>{hint}</small>}
    </label>
  );
}
export function Select({ label, value, set, options }: { label: string; value: string; set: (v: string) => void; options: [string, string][] }) {
  const id = useId();
  return <label className="f" htmlFor={id}>{label}<select id={id} value={value} onChange={(e) => set(e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>;
}
export const Check = ({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: ReactNode }) => (
  <label className="ck"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /><span>{children}</span></label>
);
export const Chips = ({ value, set, options, label }: { value: string; set: (v: string) => void; options: [string, string][]; label?: string }) => (
  <div className="chips" role="group" aria-label={label}>{options.map(([v, l]) => <button key={v} type="button" className="chip" aria-pressed={v === value} onClick={() => set(v)}>{l}</button>)}</div>
);
export const Card = ({ children, k = '', onClick }: { children: ReactNode; k?: string; onClick?: () => void }) =>
  onClick ? <button type="button" className={`card ${k}`} onClick={onClick}>{children}</button> : <div className={`card ${k}`}>{children}</div>;
export const Tag = ({ children, hot }: { children: ReactNode; hot?: boolean }) => <span className={`tag ${hot ? 'hot' : ''}`}>{children}</span>;
export const Err = ({ e }: { e?: string | null }) => (e ? <p className="err" role="alert">{e}</p> : null);
export const None = ({ children }: { children: ReactNode }) => <p className="m">{children}</p>;
export const Num = ({ children }: { children: ReactNode }) => <bdi className="num" dir="ltr">{children}</bdi>;
export const Head = ({ title, sub, back, side }: { title: ReactNode; sub?: ReactNode; back?: () => void; side?: ReactNode }) => (
  <div className="bet">
    <div className="row grow" style={{ flexWrap: 'nowrap' }}>
      {back && <button type="button" className="btn o s" onClick={back} aria-label={t('رجوع', 'Retour')}>{t('→', '←')}</button>}
      <div><h1>{title}</h1>{sub && <p className="m">{sub}</p>}</div>
    </div>{side}
  </div>
);

// ---------- البيانات ----------
/** يحمّل مسارًا ويعيد التحميل عند تغيّره. null = لا تحميل. */
export function useLoad<T = any>(path: string | null) {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: string }>({ path });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    get<T>(path).then((data) => live && setState({ path, data }), (e) => live && setState({ path, error: e.message }));
    return () => { live = false; };
  }, [path, turn]);
  const current = state.path === path ? state : { path };
  return { data: (current as any).data as T | undefined, error: (current as any).error as string | undefined, reload: useCallback(() => setTurn((x) => x + 1), []) };
}
export const Loaded = <T,>({ r, children }: { r: { data?: T; error?: string; reload: () => void }; children: (d: T) => ReactNode }) =>
  r.error ? <div className="col"><Err e={r.error} /><div><Btn k="o" s onClick={r.reload}>{t('إعادة المحاولة', 'Réessayer')}</Btn></div></div>
    : r.data === undefined ? <p className="m" role="status">{t('جارٍ التحميل…', 'Chargement…')}</p> : <>{children(r.data)}</>;

/** عملية واحدة في الوقت نفسه، مع خطأ ظاهر */
export function useAct() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);
  const run = async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try { return await work(); } catch (e) { setError((e as Error).message); } finally { lock.current = false; setBusy(false); }
  };
  return { busy, error, setError, run };
}
export const Toasts = createContext<(m: string) => void>(() => {});
export const useToast = () => useContext(Toasts);

/** شاشات فوق بعضها، وزر الرجوع في الهاتف يغلق الأخيرة */
export function useStack<V>(root: V) {
  const [stack, setStack] = useState<V[]>([root]);
  useEffect(() => {
    const pop = () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
    addEventListener('popstate', pop);
    return () => removeEventListener('popstate', pop);
  }, []);
  const top = () => scrollTo(0, 0);
  return {
    view: stack[stack.length - 1],
    push: (v: V) => { try { history.pushState(null, ''); } catch { /* داخل إطار */ } setStack((s) => [...s, v]); top(); },
    back: () => { setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)); top(); },
    reset: (v: V) => { setStack([v]); top(); },
  };
}

// ---------- QR ----------
export function Qr({ text, label }: { text: string; label: string }) {
  const svg = useMemo(() => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); }, [text]);
  return <div className="qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} />;
}
export function Scanner({ onCode }: { onCode: (text: string) => void }) {
  const [on, setOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const done = useRef(onCode);
  done.current = onCode;
  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | undefined, frame = 0, live = true;
    const canvas = document.createElement('canvas');
    const look = () => {
      const v = video.current;
      if (!live || !v) return;
      if (v.readyState >= 2) {
        const scale = Math.min(1, 640 / v.videoWidth);
        canvas.width = v.videoWidth * scale; canvas.height = v.videoHeight * scale;
        const c = canvas.getContext('2d', { willReadFrequently: true })!;
        c.drawImage(v, 0, 0, canvas.width, canvas.height);
        const found = jsQR(c.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
        if (found?.data) { setOn(false); done.current(found.data); return; }
      }
      frame = window.setTimeout(look, 150);
    };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!live) return stream.getTracks().forEach((x) => x.stop());
        video.current!.srcObject = stream;
        await video.current!.play();
        look();
      } catch {
        setOn(false);
        setError(t('تعذر فتح الكاميرا. اسمح بها من إعدادات المتصفح، أو اكتب الرقم.', 'Caméra indisponible. Autorisez-la dans le navigateur ou saisissez le numéro.'));
      }
    })();
    return () => { live = false; clearTimeout(frame); stream?.getTracks().forEach((x) => x.stop()); };
  }, [on]);
  return (
    <div className="col">
      {on && <video ref={video} playsInline muted aria-label={t('ضع الرمز أمام الكاميرا', 'Placez le code devant la caméra')} />}
      <Btn w k={on ? 'o' : ''} onClick={() => { setError(null); setOn(!on); }}><Icon n="scan" />{on ? t('إغلاق الكاميرا', 'Fermer la caméra') : t('مسح الرمز بالكاميرا', 'Scanner avec la caméra')}</Btn>
      <Err e={error} />
    </div>
  );
}

// ---------- الورق ----------
export function Sheet({ children, close }: { children: ReactNode; close: () => void }) {
  useEffect(() => { document.body.classList.add('printing'); return () => document.body.classList.remove('printing'); }, []);
  return createPortal(
    <div className="sheet" role="dialog" aria-modal="true" aria-label={t('معاينة الطباعة', 'Aperçu avant impression')}>
      <div className="bar"><Btn s onClick={() => print()}>{t('طباعة أو حفظ PDF', 'Imprimer ou enregistrer en PDF')}</Btn><Btn s k="o" onClick={close}>{t('إغلاق', 'Fermer')}</Btn>
        {self !== top && <span>{t('الطباعة تعمل في التطبيق المركّب، لا في هذه التجربة.', 'L’impression fonctionne dans l’application installée, pas dans cette démo.')}</span>}</div>
      <div className="paper">{children}</div>
    </div>, document.body);
}

// ---------- الإطار ----------
export interface Item { id: string; icon: IconName; label: string; count?: number }
export const Shell = ({ items, at, go, children }: { items: Item[]; at: string; go: (id: string) => void; children: ReactNode }) => (
  <div className="shell">
    <nav className="nav" aria-label={t('القائمة', 'Menu')}>{items.map((i) => (
      <button key={i.id} type="button" aria-current={i.id === at ? 'page' : undefined} onClick={() => go(i.id)}><Icon n={i.icon} /><span>{i.label}</span>{!!i.count && <i>{i.count}</i>}</button>
    ))}</nav>
    <main>{children}</main>
  </div>
);
