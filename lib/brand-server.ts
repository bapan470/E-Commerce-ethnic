// Server-only: store ka logo (Delhivery label ke liye).
// Supabase ki settings table me key = 'brand_settings' -> { "logo_url": "https://..." }
// Row na ho ya error aaye to khali string -- label par store ka naam chhapta hai.
import { getSupabaseAdmin } from './supabase-admin';

export async function getBrandSettings(): Promise<{ logo_url: string }> {
  try {
    const { data } = await getSupabaseAdmin()
      .from('settings')
      .select('value')
      .eq('key', 'brand_settings')
      .maybeSingle();
    const logo = (data as { value?: { logo_url?: unknown } | null } | null)?.value?.logo_url;
    return { logo_url: typeof logo === 'string' ? logo : '' };
  } catch {
    return { logo_url: '' };
  }
}
