/** الشعار. animated يحرّكه مرة واحدة (انظر brand/splash.html) */
const PETALS = ['M113 96L146 96C170.30 96 190 76.30 190 52L190 54C190 29.70 170.30 10 146 10L148 10C123.70 10 104 29.70 104 54L104 87C104 91.97 108.03 96 113 96Z', 'M113 104L146 104C170.30 104 190 123.70 190 148L190 146C190 170.30 170.30 190 146 190L148 190C123.70 190 104 170.30 104 146L104 113C104 108.03 108.03 104 113 104Z', 'M87 104L54 104C29.70 104 10 123.70 10 148L10 146C10 170.30 29.70 190 54 190L52 190C76.30 190 96 170.30 96 146L96 113C96 108.03 91.97 104 87 104Z', 'M87 96L54 96C29.70 96 10 76.30 10 52L10 54C10 29.70 29.70 10 54 10L52 10C76.30 10 96 29.70 96 54L96 87C96 91.97 91.97 96 87 96Z'];
export const Logo = ({ size = 40, animated }: { size?: number; animated?: boolean }) => {
  const c = (n: string) => (animated ? n : undefined);
  return (
    <svg role="img" aria-label="المنصة الصحية" width={size} height={size} viewBox="0 0 200 200" style={{ flex: 'none' }}>
      <g className={c('beat')}>
        {PETALS.map((d, i) => <path key={i} className={c(`p p${i + 1}`)} d={d} fill={['#ffffff', '#c9c2ff', '#ffffff', '#ffb3a3'][i]} />)}
        <circle className={c('disc')} cx="100" cy="100" r="25" fill="#35299a" />
        <path className={c('tick')} d="M89 100.5l8 8.5 15-17" pathLength="1" fill="none" stroke="#fff" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
};
