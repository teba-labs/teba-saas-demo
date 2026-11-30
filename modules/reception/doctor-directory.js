import { getSupabaseClient } from '../../core/supabase-client.js';
import { offlineDb } from '../../offline/database.js';

const db = () => getSupabaseClient();
const normalize = value => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
const localKey = (tenantId, branchId, name, title) =>
  'doctor-directory:' + tenantId + ':' + branchId + ':' + normalize(name) + ':' + normalize(title);

function toLocal(row, pending = false) {
  return {
    key: localKey(row.tenant_id, row.branch_id, row.display_name, row.title),
    tenant_id: row.tenant_id, branch_id: row.branch_id,
    display_name: row.display_name, title: row.title || '',
    normalized_name: normalize(row.display_name), normalized_title: normalize(row.title),
    local_pending: pending, updated_at: row.updated_at || new Date().toISOString(),
  };
}

async function localRows(tenantId, branchId) {
  const rows = await offlineDb.sync_meta.toArray();
  return rows.filter(row => row.key?.startsWith('doctor-directory:') &&
    row.tenant_id === tenantId && row.branch_id === branchId && row.display_name);
}

async function syncPending(tenantId, branchId) {
  const pending = (await localRows(tenantId, branchId)).filter(row => row.local_pending);
  for (const row of pending) {
    const { data, error } = await db().from('doctor_directory').upsert({
      tenant_id: tenantId, branch_id: branchId, display_name: row.display_name,
      title: row.title || '', normalized_name: row.normalized_name,
      normalized_title: row.normalized_title, is_active: true,
    }, { onConflict: 'tenant_id,branch_id,normalized_name,normalized_title' })
      .select('id,tenant_id,branch_id,display_name,title,updated_at').single();
    if (error) {
      if (/fetch|network|offline/i.test(error.message || '')) return;
      throw error;
    }
    await offlineDb.sync_meta.put(toLocal(data, false));
  }
}

export async function listDoctorDirectory({ tenantId, branchId } = {}) {
  if (!tenantId || !branchId) throw new Error('بيانات المعمل والفرع مطلوبة لعرض قائمة الأطباء.');
  const local = await localRows(tenantId, branchId);
  if (globalThis.navigator?.onLine === false) return local.filter(row => row.is_active !== false);
  await syncPending(tenantId, branchId);
  const { data, error } = await db().from('doctor_directory')
    .select('id,tenant_id,branch_id,display_name,title,updated_at')
    .eq('tenant_id', tenantId).eq('branch_id', branchId).eq('is_active', true)
    .order('display_name').limit(500);
  if (error) {
    if (/fetch|network|offline/i.test(error.message || '')) return local;
    throw error;
  }
  for (const row of data || []) await offlineDb.sync_meta.put(toLocal(row, false));
  const merged = new Map();
  for (const row of [...local, ...(data || [])]) {
    const key = localKey(tenantId, branchId, row.display_name, row.title);
    merged.set(key, { ...row, key });
  }
  return [...merged.values()].filter(row => row.is_active !== false)
    .sort((a, b) => a.display_name.localeCompare(b.display_name, 'ar'));
}

export async function rememberDoctor({ tenantId, branchId, displayName, title = '' } = {}) {
  const name = String(displayName || '').trim().replace(/\s+/g, ' ');
  const doctorTitle = String(title || '').trim().slice(0, 40);
  if (!tenantId || !branchId || name.length < 2) throw new Error('اكتب اسم الطبيب بشكل صحيح.');
  const local = toLocal({
    tenant_id: tenantId, branch_id: branchId, display_name: name, title: doctorTitle,
  }, true);
  await offlineDb.sync_meta.put(local);
  if (globalThis.navigator?.onLine === false) return { queued: true };
  const { data, error } = await db().from('doctor_directory').upsert({
    tenant_id: tenantId, branch_id: branchId, display_name: name, title: doctorTitle,
    normalized_name: normalize(name), normalized_title: normalize(doctorTitle), is_active: true,
  }, { onConflict: 'tenant_id,branch_id,normalized_name,normalized_title' })
    .select('id,tenant_id,branch_id,display_name,title,updated_at').single();
  if (error) {
    if (/fetch|network|offline/i.test(error.message || '')) return { queued: true };
    throw error;
  }
  await offlineDb.sync_meta.put(toLocal(data, false));
  return data;
}
