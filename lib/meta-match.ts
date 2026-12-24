// Meta "advanced matching": checkout me bhari details is browser me yaad rakhte hain,
// taaki agli page load par Pixel unhe fbq('init') ke saath bheje (Pixel khud hash karta hai).
export function saveMetaMatch(d: {
  email?: string;
  phone?: string;
  firstName?: string;
  lastName?: string;
  city?: string;
  state?: string;
  pincode?: string;
  country?: string;
}) {
  const text = (v?: string) => (v ?? '').trim().toLowerCase();
  const compact = (v?: string) => text(v).replace(/\s+/g, '');
  const india = !d.country || text(d.country) === 'india';
  let ph = (d.phone ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if (india && ph.length === 10) ph = `91${ph}`;

  const data = {
    em: text(d.email),
    ph,
    fn: text(d.firstName),
    ln: text(d.lastName),
    ct: compact(d.city),
    st: compact(d.state),
    zp: compact(d.pincode),
    country: india ? 'in' : '',
  };
  try {
    localStorage.setItem('meta_match', JSON.stringify(Object.fromEntries(Object.entries(data).filter(([, v]) => v))));
  } catch {
    // storage band ho (private mode) to bina matching ke chalega
  }
}
