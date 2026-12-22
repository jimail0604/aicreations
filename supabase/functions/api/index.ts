/**
 * BiToBi — Supabase Edge Function (`api`)
 *
 * Single-function API for the marketplace. Deploy with JWT verification OFF:
 *   Dashboard: Edge Functions → api → disable "Verify JWT"
 *   CLI:       supabase functions deploy api --no-verify-jwt
 *
 * Automatic platform secrets: SUPABASE_URL, SUPABASE_SECRET_KEYS (or legacy
 * SUPABASE_SERVICE_ROLE_KEY). Optional secrets:
 *   ERGO_EMAIL_PROVIDER  "resend" or "brevo" (auto-detected from API keys otherwise)
 *   RESEND_API_KEY       Resend HTTP API key
 *   BREVO_API_KEY        Brevo HTTP API key
 *   ERGO_EMAIL_FROM      verified sender, e.g. "BiToBi <no-reply@example.gr>"
 *   ERGO_DEMO_MODE=true  show demoCode if the configured email provider fails
 *   ERGO_INSECURE_COOKIES=1  omit Secure from cookies (only for local HTTP tests)
 */

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

const SESSION_COOKIE = 'ergo_session';
const SESSION_LIFETIME_DAYS = 7;
const MAX_BODY_BYTES = 3 * 1024 * 1024;
const MAX_PHOTO_BYTES = 1200 * 1024;
const MAX_PROJECT_PHOTO_BYTES = 2 * 1024 * 1024;
const MAX_PROJECT_PHOTOS = 6;
const MAX_PROJECT_ATTACHMENTS = 8;
const MAX_PROJECT_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const PROFILE_EDIT_TOKEN_MINUTES = 15;
const VERIFICATION_LIFETIME_MINUTES = 30;
const VERIFICATION_RESEND_SECONDS = 30;
const VERIFICATION_MAX_ATTEMPTS = 6;
const PBKDF2_ITERATIONS = 100000;
const BUCKET_PROFILE_PHOTOS = 'profile-photos';
const BUCKET_PROJECT_PHOTOS = 'project-photos';
const BUCKET_PROJECT_ATTACHMENTS = 'project-attachments';
const VALID_CATEGORIES = new Set(['lighting', 'metal', 'wood', 'marble', 'renovation']);
const ALLOWED_ATTACHMENT_EXTENSIONS = new Set([
  '.pdf', '.dwg', '.dxf', '.step', '.stp', '.iges', '.igs', '.3dm', '.zip', '.jpg', '.jpeg', '.png',
]);
const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const VERIFICATION_SUBJECT = 'Ο κωδικός επαλήθευσης email σας — BiToBi';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type JsonObject = Record<string, unknown>;
type RouteHandler = (request: Request, match: RegExpExecArray) => Promise<Response>;

interface ProfileRow {
  id: number;
  email: string;
  password_salt: string;
  password_hash: string;
  company_name: string;
  vat_number: string | null;
  sector: string;
  city: string | null;
  phone: string | null;
  contact_name: string | null;
  description: string | null;
  verified: boolean;
  email_verified_at: string | null;
  verification_salt: string | null;
  verification_code_hash: string | null;
  verification_expires_at: string | null;
  verification_attempts: number;
  verification_sent_at: string | null;
  photo_path: string | null;
  photo_content_type: string | null;
  photo_updated_at: string | null;
  created_at: string;
  updated_at: string;
}

interface ProjectRow {
  id: number;
  reference: string;
  profile_id: number;
  title: string;
  category: string;
  description: string;
  materials: string | null;
  budget_min: number;
  budget_max: number;
  delivery_date: string;
  location: string;
  eco: boolean;
  attachments: unknown;
  offers: number;
  posted_at: string;
}

interface ProjectPhotoRow {
  id: number;
  project_id: number;
  storage_path: string;
  content_type: string;
  sort_order: number;
}

interface ProjectAttachmentRow {
  id: number;
  project_id: number;
  file_name: string;
  content_type: string;
  file_size: number;
  storage_path: string;
  sort_order: number;
}

interface ProjectOfferRow {
  id: number;
  reference: string;
  project_id: number;
  profile_id: number;
  price: number;
  delivery_weeks: number;
  note: string;
  certified: boolean;
  created_at: string;
  updated_at: string;
}

interface AuthContext {
  row: ProfileRow;
  dto: JsonObject;
}

interface EmailConfig {
  provider: 'resend' | 'brevo';
  apiKey: string;
  from: string;
}

// ---------------------------------------------------------------------------
// Environment, Supabase client and HTTP errors
// ---------------------------------------------------------------------------

class ApiFailure extends Error {
  readonly status: number;
  readonly payload: JsonObject;

  constructor(status: number, message: string, extra: JsonObject = {}) {
    super(message);
    this.name = 'ApiFailure';
    this.status = status;
    this.payload = { ok: false, error: message, ...extra };
  }
}

function apiFail(status: number, message: string, field?: string): never {
  throw new ApiFailure(status, message, field ? { field } : {});
}

function envValue(name: string): string {
  try {
    return Deno.env.get(name) ?? '';
  } catch (_error) {
    return '';
  }
}

function resolveSecretKey(): string {
  const rawKeys = envValue('SUPABASE_SECRET_KEYS').trim();
  if (rawKeys) {
    try {
      const parsed = JSON.parse(rawKeys) as Record<string, unknown>;
      const preferred = parsed?.default ?? Object.values(parsed ?? {})[0];
      if (typeof preferred === 'string' && preferred.trim()) return preferred.trim();
    } catch (error) {
      console.error('SUPABASE_SECRET_KEYS is not valid JSON:', error);
    }
  }
  const legacy = envValue('SUPABASE_SERVICE_ROLE_KEY').trim() || envValue('SUPABASE_SECRET_KEY').trim();
  if (legacy) return legacy;
  throw new Error('Supabase secret key is not configured (SUPABASE_SECRET_KEYS / SUPABASE_SERVICE_ROLE_KEY).');
}

let cachedDb: SupabaseClient | null = null;

function getDb(): SupabaseClient {
  if (cachedDb) return cachedDb;
  const url = envValue('SUPABASE_URL').trim().replace(/\/+$/, '');
  if (!url) throw new Error('SUPABASE_URL is not configured.');
  const secretKey = resolveSecretKey();
  const opaqueSecret = secretKey.startsWith('sb_secret_');
  // New `sb_secret_...` keys must travel on `apikey` only; supabase-js also copies
  // the key into Authorization, which the platform rejects for non-JWT secrets.
  const serviceFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (opaqueSecret && init?.headers) {
      const headers = new Headers(init.headers);
      if (headers.get('authorization') === `Bearer ${secretKey}`) headers.delete('authorization');
      if (!headers.has('apikey')) headers.set('apikey', secretKey);
      init = { ...init, headers };
    }
    return globalThis.fetch(input, init);
  };
  cachedDb = createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: serviceFetch as typeof fetch },
  });
  return cachedDb;
}

function throwDb(error: unknown, context: string, message = 'Σφάλμα διακομιστή.'): never {
  console.error(`[db:${context}]`, error);
  throw new ApiFailure(500, message);
}

function jsonResponse(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });
}

function apiErrorResponse(status: number, message: string, field?: string): Response {
  const payload: JsonObject = { ok: false, error: message };
  if (field) payload.field = field;
  return jsonResponse(payload, status);
}

class BodyTooLargeError extends Error {}

const textEncoder = new TextEncoder();

async function readJsonBody(request: Request, maxBytes = MAX_BODY_BYTES): Promise<JsonObject | null> {
  const lengthHeader = request.headers.get('content-length');
  if (lengthHeader !== null) {
    const declared = Number(lengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) throw new BodyTooLargeError();
  }
  const raw = await request.text();
  if (!raw.trim()) return null;
  if (textEncoder.encode(raw).byteLength > maxBytes) throw new BodyTooLargeError();
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as JsonObject;
  } catch (_error) {
    return null;
  }
}

async function requireJsonBody(
  request: Request,
  maxBytes = MAX_BODY_BYTES,
  tooLargeMessage = 'Μη έγκυρο αίτημα.',
): Promise<JsonObject> {
  let body: JsonObject | null;
  try {
    body = await readJsonBody(request, maxBytes);
  } catch (error) {
    if (error instanceof BodyTooLargeError) apiFail(400, tooLargeMessage);
    throw error;
  }
  if (!body) apiFail(400, 'Μη έγκυρο αίτημα.');
  return body;
}

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

const str = (value: unknown): string => (value === null || value === undefined ? '' : String(value));
const trimmed = (value: unknown): string => str(value).trim();

function bodyString(body: JsonObject | null, name: string): string {
  if (!body) return '';
  return trimmed(body[name]);
}

function bodyRawString(body: JsonObject | null, name: string): string {
  if (!body) return '';
  return str(body[name]);
}

function bodyBool(body: JsonObject | null, name: string): boolean {
  if (!body) return false;
  return Boolean(body[name]);
}

function bodyInt(body: JsonObject | null, name: string): number {
  if (!body) return 0;
  const value = body[name];
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= -2147483648 && value <= 2147483647 ? value : 0;
  }
  const text = String(value).trim();
  if (!/^[+-]?\d+$/.test(text)) return 0;
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < -2147483648 || parsed > 2147483647) return 0;
  return parsed;
}

function toIso(value: unknown): string {
  if (!value) return '';
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

function toMillis(value: unknown): number {
  const date = new Date(String(value ?? ''));
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function formatUtcSeconds(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let output = '';
  for (const byte of bytes) output += byte.toString(16).padStart(2, '0');
  return output;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function secureToken(): string {
  return bytesToHex(randomBytes(32));
}

function randomInt(minInclusive: number, maxExclusive: number): number {
  const range = maxExclusive - minInclusive;
  if (range <= 0) return minInclusive;
  const limit = Math.floor(0x100000000 / range) * range;
  const buffer = new Uint32Array(1);
  let value = 0;
  do {
    crypto.getRandomValues(buffer);
    value = buffer[0];
  } while (value >= limit);
  return minInclusive + (value % range);
}

function generateVerificationCode(): string {
  return String(randomInt(0, 1000000)).padStart(6, '0');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value));
  return bytesToHex(new Uint8Array(digest));
}

async function derivePasswordHash(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey('raw', textEncoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

function timingSafeEqualBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

async function testPasswordHash(password: string, saltBase64: string, hashBase64: string): Promise<boolean> {
  try {
    const salt = base64ToBytes(saltBase64);
    const expected = base64ToBytes(hashBase64);
    if (expected.length === 0) return false;
    const actual = await derivePasswordHash(password, salt);
    return timingSafeEqualBytes(actual, expected);
  } catch (_error) {
    return false;
  }
}

function testEmailAddress(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function testImageSignature(bytes: Uint8Array, contentType: string): boolean {
  if (!bytes || bytes.length < 12) return false;
  if (contentType === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (contentType === 'image/png') return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (contentType === 'image/webp') {
    const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    return riff === 'RIFF' && webp === 'WEBP';
  }
  return false;
}

function decodePhotoDataUrl(dataUrl: string): { contentType: string; base64: string } | null {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) return null;
  return { contentType: match[1], base64: match[2].replace(/\s/g, '') };
}

function formatFileSizeLabel(bytes: number): string {
  const count = Number(bytes) || 0;
  if (count >= 1048576) return `${(count / 1048576).toFixed(1)} MB`;
  if (count >= 1024) return `${Math.round(count / 1024)} KB`;
  return `${count} B`;
}

function formatVatDisplay(vat: string): string {
  if (!vat || vat.length !== 9) return vat;
  return `${vat.slice(0, 3)} ${vat.slice(3, 6)} ${vat.slice(6, 9)}`;
}

function getCompanyInitials(name: string): string {
  const clean = str(name);
  if (!clean.trim()) return 'ΕΤ';
  const letters = Array.from(clean).filter((character) => /\p{L}/u.test(character));
  if (letters.length === 0) return 'ΕΤ';
  return letters.slice(0, 2).join('').toUpperCase();
}

function normalizeContentType(value: unknown): string {
  const candidate = str(value).trim();
  if (!candidate || candidate.length > 100 || !/^[\x20-\x7E]+$/.test(candidate)) return 'application/octet-stream';
  return candidate;
}

function attachmentExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return '';
  const extension = fileName.slice(dot).toLowerCase();
  return ALLOWED_ATTACHMENT_EXTENSIONS.has(extension) ? extension : '';
}

function parseDeliveryDate(raw: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(raw.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function todayInAthens(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Athens', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    return `${pick('year')}-${pick('month')}-${pick('day')}`;
  } catch (_error) {
    return new Date().toISOString().slice(0, 10);
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

// ---------------------------------------------------------------------------
// DTO builders and Storage URLs
// ---------------------------------------------------------------------------

function publicStorageUrl(bucket: string, path: string): string {
  return getDb().storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

function profilePhotoUrl(row: Pick<ProfileRow, 'id' | 'photo_path' | 'photo_updated_at'>): string {
  if (!row.photo_path) return '';
  const base = `/api/profile/photo/${row.id}`;
  const version = row.photo_updated_at ? Math.floor(toMillis(row.photo_updated_at)) * 10000 : 0;
  return `${base}?v=${version}`;
}

function projectPhotoUrl(row: ProjectPhotoRow): string {
  return publicStorageUrl(BUCKET_PROJECT_PHOTOS, row.storage_path);
}

function toProfileDto(row: ProfileRow): JsonObject {
  const createdAt = new Date(row.created_at);
  const updatedAt = new Date(row.updated_at);
  const vat = str(row.vat_number);
  const hasPhoto = Boolean(row.photo_path);
  return {
    id: Number(row.id),
    email: str(row.email),
    companyName: str(row.company_name),
    vat,
    vatDisplay: formatVatDisplay(vat),
    sector: str(row.sector),
    city: str(row.city),
    phone: str(row.phone),
    contactName: str(row.contact_name),
    description: str(row.description),
    verified: Boolean(row.verified),
    emailVerified: Boolean(row.verified),
    emailVerifiedAt: row.email_verified_at ? toIso(row.email_verified_at) : '',
    hasPhoto,
    photoUrl: hasPhoto ? profilePhotoUrl(row) : '',
    initials: getCompanyInitials(row.company_name),
    memberSince: `${String(createdAt.getUTCMonth() + 1).padStart(2, '0')}/${createdAt.getUTCFullYear()}`,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    reference: `ERG-${createdAt.getUTCFullYear()}-${String(row.id).padStart(4, '0')}`,
  };
}

function toProjectCompanyDto(profile: ProfileRow): JsonObject {
  const vat = str(profile.vat_number);
  const hasPhoto = Boolean(profile.photo_path);
  const initials = getCompanyInitials(profile.company_name);
  return {
    id: `profile-${profile.id}`,
    profileId: Number(profile.id),
    name: str(profile.company_name),
    monogram: initials,
    initials,
    field: str(profile.sector),
    sector: str(profile.sector),
    city: str(profile.city),
    taxId: formatVatDisplay(vat),
    vat,
    vatDisplay: formatVatDisplay(vat),
    verified: Boolean(profile.verified),
    emailVerified: Boolean(profile.verified),
    hasPhoto,
    photoUrl: hasPhoto ? profilePhotoUrl(profile) : '',
    description: str(profile.description),
    since: new Date(profile.created_at).getUTCFullYear(),
  };
}

function parseLegacyAttachments(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw.filter((item) => item !== null && item !== undefined);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch (_error) {
      return [];
    }
  }
  return [];
}

function toProjectDto(
  project: ProjectRow,
  owner: ProfileRow | undefined,
  photos: ProjectPhotoRow[],
  attachmentRows: ProjectAttachmentRow[],
): JsonObject {
  const postedAt = new Date(project.posted_at);
  const deliveryDate = new Date(`${String(project.delivery_date).slice(0, 10)}T00:00:00.000Z`);
  const nowMs = Date.now();
  const description = str(project.description);
  const summary = description.length > 190 ? `${description.slice(0, 187).trimEnd()}…` : description;
  const materials = str(project.materials);
  const materialsList = materials.trim()
    ? materials.split(/[,·\n]/).map((item) => item.trim()).filter((item) => item.length > 0)
    : [];
  let deliveryWeeks = Math.max(1, Math.ceil((deliveryDate.getTime() - nowMs) / (7 * 24 * 60 * 60 * 1000)));
  if (!Number.isFinite(deliveryWeeks)) deliveryWeeks = 1;
  let bidsDeadline = new Date(postedAt.getTime() + 14 * 24 * 60 * 60 * 1000);
  if (bidsDeadline.getTime() > deliveryDate.getTime()) {
    bidsDeadline = new Date(deliveryDate.getTime() - 24 * 60 * 60 * 1000);
  }
  if (bidsDeadline.getTime() < postedAt.getTime()) bidsDeadline = postedAt;

  const photoDtos = photos.map((photo) => ({ id: Number(photo.id), url: projectPhotoUrl(photo) }));
  const attachmentDtos = attachmentRows.map((file) => {
    const bytes = Number(file.file_size) || 0;
    return {
      id: Number(file.id),
      name: str(file.file_name),
      contentType: str(file.content_type),
      bytes,
      size: formatFileSizeLabel(bytes),
      url: `/api/projects/${project.id}/attachments/${file.id}`,
    };
  });
  const legacyAttachments = parseLegacyAttachments(project.attachments);

  return {
    id: str(project.reference),
    dbId: Number(project.id),
    isRemote: true,
    photos: photoDtos,
    companyId: owner ? `profile-${owner.id}` : null,
    company: owner ? toProjectCompanyDto(owner) : { masked: true },
    category: str(project.category),
    title: str(project.title),
    summary,
    details: description,
    requirements: [],
    materials,
    materialsList,
    attachmentCount: attachmentDtos.length || legacyAttachments.length,
    attachments: owner ? (attachmentDtos.length ? attachmentDtos : legacyAttachments) : [],
    budgetMin: Number(project.budget_min),
    budgetMax: Number(project.budget_max),
    deliveryWeeks,
    deliveryDate: formatUtcSeconds(deliveryDate),
    bidsDeadline: formatUtcSeconds(bidsDeadline),
    location: str(project.location),
    eco: Boolean(project.eco),
    offers: Number(project.offers) || 0,
    postedAt: postedAt.getTime(),
    isNew: postedAt.getTime() > nowMs - 3 * 24 * 60 * 60 * 1000,
  };
}

// ---------------------------------------------------------------------------
// Email delivery (Resend / Brevo HTTP APIs)
// ---------------------------------------------------------------------------

function getEmailConfig(): EmailConfig | null {
  const requested = envValue('ERGO_EMAIL_PROVIDER').trim().toLowerCase();
  const resendKey = envValue('RESEND_API_KEY').trim();
  const brevoKey = envValue('BREVO_API_KEY').trim();
  const from = envValue('ERGO_EMAIL_FROM').trim();
  if (!from) return null;
  if (requested === 'resend') return resendKey ? { provider: 'resend', apiKey: resendKey, from } : null;
  if (requested === 'brevo') return brevoKey ? { provider: 'brevo', apiKey: brevoKey, from } : null;
  if (requested) return null;
  if (resendKey) return { provider: 'resend', apiKey: resendKey, from };
  if (brevoKey) return { provider: 'brevo', apiKey: brevoKey, from };
  return null;
}

function verificationEmailHtml(companyName: string, code: string): string {
  const safeCompany = escapeHtml(companyName);
  return `<div style="font-family:Arial,Helvetica,sans-serif;color:#18181B;line-height:1.6;max-width:560px">
  <p style="font-size:12px;letter-spacing:.12em;color:#008271;text-transform:uppercase">BiToBi</p>
  <h2 style="font-size:22px;margin:12px 0">Επαλήθευση εταιρικού email</h2>
  <p>Καλώς ήρθατε, <strong>${safeCompany}</strong>.</p>
  <p>Ο κωδικός επαλήθευσης για τον λογαριασμό σας είναι:</p>
  <p style="font-size:30px;font-weight:700;letter-spacing:8px;margin:22px 0;color:#1E3A5F">${code}</p>
  <p>Ο κωδικός ισχύει για ${VERIFICATION_LIFETIME_MINUTES} λεπτά. Αν δεν δημιουργήσατε εσείς τον λογαριασμό, αγνοήστε αυτό το μήνυμα.</p>
  <p style="margin-top:24px;font-size:12px;color:#6B6B73">BiToBi — Επαληθευμένες ελληνικές επιχειρήσεις</p>
</div>`;
}

function parseSender(from: string): { name: string; email: string } {
  const match = /^\s*(.*?)\s*<([^<>\s]+)>\s*$/.exec(from);
  if (match) return { name: match[1] || 'BiToBi', email: match[2] };
  return { name: 'BiToBi', email: from.trim() };
}

async function sendVerificationEmail(to: string, companyName: string, code: string): Promise<boolean> {
  const config = getEmailConfig();
  if (!config) return false;
  const html = verificationEmailHtml(companyName, code);
  try {
    if (config.provider === 'resend') {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: config.from, to: [to], subject: VERIFICATION_SUBJECT, html }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        console.error(`Resend delivery failed (${response.status}): ${detail.slice(0, 300)}`);
        return false;
      }
      return true;
    }
    const sender = parseSender(config.from);
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': config.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender, to: [{ email: to }], subject: VERIFICATION_SUBJECT, htmlContent: html }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.error(`Brevo delivery failed (${response.status}): ${detail.slice(0, 300)}`);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Verification email delivery error:', error instanceof Error ? error.message : error);
    return false;
  }
}

function verificationExtras(code: string, sent: boolean): JsonObject {
  const configured = getEmailConfig() !== null;
  const demoModeValue = envValue('ERGO_DEMO_MODE').trim().toLowerCase();
  const demoFallbackAllowed = demoModeValue === 'true' || demoModeValue === '1';
  if (!sent && (!configured || demoFallbackAllowed)) return { demoCode: code, demoMode: true };
  return {};
}

// ---------------------------------------------------------------------------
// Database helpers: sessions, auth, edit tokens, projects
// ---------------------------------------------------------------------------

function getCookieValue(request: Request, name: string): string {
  const header = request.headers.get('cookie') ?? '';
  for (const piece of header.split(';')) {
    const separator = piece.indexOf('=');
    if (separator < 0) continue;
    if (piece.slice(0, separator).trim() !== name) continue;
    const raw = piece.slice(separator + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch (_error) {
      return raw;
    }
  }
  return '';
}

function sessionCookie(token: string): string {
  const secure = envValue('ERGO_INSECURE_COOKIES') === '1' ? '' : '; Secure';
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_LIFETIME_DAYS * 86400}${secure}`;
}

function clearSessionCookie(): string {
  const secure = envValue('ERGO_INSECURE_COOKIES') === '1' ? '' : '; Secure';
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

async function fetchProfileById(db: SupabaseClient, profileId: number): Promise<ProfileRow | null> {
  const { data, error } = await db.from('profiles').select('*').eq('id', profileId).maybeSingle();
  if (error) throwDb(error, 'profile-by-id');
  return (data as unknown as ProfileRow | null) ?? null;
}

async function fetchProfileByEmail(db: SupabaseClient, email: string): Promise<ProfileRow | null> {
  const { data, error } = await db.from('profiles').select('*').eq('email', email).maybeSingle();
  if (error) throwDb(error, 'profile-by-email');
  return (data as unknown as ProfileRow | null) ?? null;
}

async function getAuthContext(request: Request): Promise<AuthContext | null> {
  const token = getCookieValue(request, SESSION_COOKIE);
  if (!token) return null;
  const db = getDb();
  const tokenHash = await sha256Hex(token);
  const { data: session, error } = await db.from('sessions').select('profile_id, expires_at').eq('token_hash', tokenHash).maybeSingle();
  if (error) throwDb(error, 'session-lookup');
  if (!session) return null;
  if (toMillis((session as { expires_at: string }).expires_at) <= Date.now()) return null;
  const profile = await fetchProfileById(db, Number((session as { profile_id: number }).profile_id));
  if (!profile) return null;
  return { row: profile, dto: toProfileDto(profile) };
}

async function requireAuth(request: Request, message = 'Απαιτείται σύνδεση.'): Promise<AuthContext> {
  const context = await getAuthContext(request);
  if (!context) apiFail(401, message);
  return context;
}

async function createSession(db: SupabaseClient, profileId: number): Promise<{ token: string; expiresAt: Date }> {
  const now = new Date();
  const { error: cleanupError } = await db.from('sessions').delete().lte('expires_at', now.toISOString());
  if (cleanupError) console.error('[db:session-cleanup]', cleanupError);
  const token = secureToken();
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_DAYS * 86400 * 1000);
  const { error } = await db.from('sessions').insert({
    token_hash: tokenHash,
    profile_id: profileId,
    expires_at: expiresAt.toISOString(),
  });
  if (error) throwDb(error, 'session-create');
  return { token, expiresAt };
}

async function deleteProfileEditTokens(db: SupabaseClient, profileId: number): Promise<void> {
  const { error } = await db.from('profile_edit_tokens').delete().eq('profile_id', profileId);
  if (error) throwDb(error, 'edit-token-delete');
}

async function createEditToken(db: SupabaseClient, profileId: number): Promise<{ token: string; expiresAt: string }> {
  const now = new Date();
  const { error: expiredError } = await db.from('profile_edit_tokens').delete().lte('expires_at', now.toISOString());
  if (expiredError) throwDb(expiredError, 'edit-token-cleanup');
  await deleteProfileEditTokens(db, profileId);
  const token = secureToken();
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(now.getTime() + PROFILE_EDIT_TOKEN_MINUTES * 60 * 1000);
  const { error } = await db.from('profile_edit_tokens').insert({
    token_hash: tokenHash,
    profile_id: profileId,
    expires_at: expiresAt.toISOString(),
  });
  if (error) throwDb(error, 'edit-token-create');
  return { token, expiresAt: expiresAt.toISOString() };
}

async function getEditTokenProfileId(db: SupabaseClient, token: string): Promise<number> {
  if (!token.trim()) return 0;
  const tokenHash = await sha256Hex(token);
  const { data, error } = await db.from('profile_edit_tokens')
    .select('profile_id, expires_at')
    .eq('token_hash', tokenHash)
    .maybeSingle();
  if (error) throwDb(error, 'edit-token-lookup');
  if (!data) return 0;
  const row = data as { profile_id: number; expires_at: string };
  if (toMillis(row.expires_at) <= Date.now()) return 0;
  return Number(row.profile_id) || 0;
}

async function uniqueReference(
  db: SupabaseClient,
  table: 'projects' | 'project_offers',
  prefix: string,
): Promise<string> {
  const year = new Date().getUTCFullYear();
  let candidate = '';
  for (let attempt = 0; attempt < 30; attempt += 1) {
    candidate = `${prefix}-${year}-${randomInt(1000, 10000)}`;
    const { data, error } = await db.from(table).select('id').eq('reference', candidate).maybeSingle();
    if (error) throwDb(error, 'reference-check');
    if (!data) return candidate;
  }
  return candidate;
}

async function loadProjectDtos(
  db: SupabaseClient,
  projects: ProjectRow[],
  profiles?: Map<number, ProfileRow>,
): Promise<JsonObject[]> {
  if (projects.length === 0) return [];
  const ids = projects.map((project) => Number(project.id));
  const [photosResult, attachmentsResult] = await Promise.all([
    db.from('project_photos').select('*').in('project_id', ids)
      .order('sort_order', { ascending: true }).order('id', { ascending: true }),
    db.from('project_attachments').select('*').in('project_id', ids)
      .order('sort_order', { ascending: true }).order('id', { ascending: true }),
  ]);
  if (photosResult.error) throwDb(photosResult.error, 'project-photos');
  if (attachmentsResult.error) throwDb(attachmentsResult.error, 'project-attachments');

  const photosByProject = new Map<number, ProjectPhotoRow[]>();
  for (const photo of (photosResult.data ?? []) as unknown as ProjectPhotoRow[]) {
    const key = Number(photo.project_id);
    const list = photosByProject.get(key) ?? [];
    list.push(photo);
    photosByProject.set(key, list);
  }
  const attachmentsByProject = new Map<number, ProjectAttachmentRow[]>();
  for (const file of (attachmentsResult.data ?? []) as unknown as ProjectAttachmentRow[]) {
    const key = Number(file.project_id);
    const list = attachmentsByProject.get(key) ?? [];
    list.push(file);
    attachmentsByProject.set(key, list);
  }

  return projects.map((project) => {
    const owner = profiles?.get(Number(project.profile_id));
    return toProjectDto(
      project,
      owner,
      photosByProject.get(Number(project.id)) ?? [],
      attachmentsByProject.get(Number(project.id)) ?? [],
    );
  });
}

async function removeStorageObjects(bucket: string, paths: string[]): Promise<void> {
  const uniquePaths = [...new Set(paths.filter((path) => Boolean(path)))];
  if (uniquePaths.length === 0) return;
  try {
    const { error } = await getDb().storage.from(bucket).remove(uniquePaths);
    if (error) console.error(`[storage:${bucket}] remove failed:`, error.message);
  } catch (error) {
    console.error(`[storage:${bucket}] remove exception:`, error);
  }
}

async function setVerificationCode(
  db: SupabaseClient,
  profileId: number,
  email: string,
  companyName: string,
): Promise<{ code: string; sent: boolean; expiresAt: string }> {
  const code = generateVerificationCode();
  const salt = randomBytes(16);
  const hash = await derivePasswordHash(code, salt);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + VERIFICATION_LIFETIME_MINUTES * 60 * 1000);
  const { error } = await db.from('profiles').update({
    verification_salt: bytesToBase64(salt),
    verification_code_hash: bytesToBase64(hash),
    verification_expires_at: expiresAt.toISOString(),
    verification_attempts: 0,
    verification_sent_at: now.toISOString(),
    updated_at: now.toISOString(),
  }).eq('id', profileId);
  if (error) throwDb(error, 'verification-code-save');
  const sent = await sendVerificationEmail(email, companyName, code);
  if (!sent && getEmailConfig() !== null) console.log(`Verification email was not delivered (profile ${profileId}).`);
  return { code, sent, expiresAt: expiresAt.toISOString() };
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: string }).code === '23505');
}

// ---------------------------------------------------------------------------
// Route handlers: health and authentication
// ---------------------------------------------------------------------------

async function handleHealth(): Promise<Response> {
  const db = getDb();
  const { error } = await db.from('profiles').select('id').limit(1);
  if (error) {
    console.error('[db:health]', error);
    return jsonResponse({ ok: false, error: 'Η βάση δεδομένων δεν είναι διαθέσιμη.' }, 503);
  }
  return jsonResponse({ ok: true, database: 'ErgoNetwork', provider: 'supabase', time: new Date().toISOString() });
}

async function handleAuthMe(request: Request): Promise<Response> {
  const context = await getAuthContext(request);
  if (!context) apiFail(401, 'Δεν υπάρχει ενεργή σύνδεση.');
  return jsonResponse({ ok: true, profile: context.dto });
}

async function handleLogin(request: Request): Promise<Response> {
  const body = await requireJsonBody(request);
  const email = bodyString(body, 'email').toLowerCase();
  const password = bodyRawString(body, 'password');
  if (!testEmailAddress(email)) apiFail(400, 'Συμπληρώστε έγκυρο εταιρικό email.', 'email');
  if (!password.trim()) apiFail(400, 'Συμπληρώστε τον κωδικό πρόσβασης.', 'password');
  const db = getDb();
  const profile = await fetchProfileByEmail(db, email);
  if (!profile) apiFail(401, 'Λανθασμένο email ή κωδικός πρόσβασης.');
  const valid = await testPasswordHash(password, str(profile.password_salt), str(profile.password_hash));
  if (!valid) apiFail(401, 'Λανθασμένο email ή κωδικός πρόσβασης.');
  if (!profile.verified) {
    throw new ApiFailure(
      403,
      'Το email σας δεν έχει επαληθευτεί. Συμπληρώστε τον 6ψήφιο κωδικό που στάλθηκε στο email σας.',
      { code: 'EMAIL_NOT_VERIFIED', email },
    );
  }
  const session = await createSession(db, Number(profile.id));
  return jsonResponse({ ok: true, profile: toProfileDto(profile) }, 200, { 'Set-Cookie': sessionCookie(session.token) });
}

async function handleRegister(request: Request): Promise<Response> {
  const body = await requireJsonBody(request);
  const companyName = bodyString(body, 'companyName');
  const vat = bodyString(body, 'vat').replace(/\D/g, '');
  const sector = bodyString(body, 'sector');
  const email = bodyString(body, 'email').toLowerCase();
  const phone = bodyString(body, 'phone');
  const contactName = bodyString(body, 'contactName');
  const description = bodyString(body, 'description');
  const password = bodyRawString(body, 'password');

  if (companyName.length < 3) apiFail(400, 'Συμπληρώστε την πλήρη επωνυμία της εταιρείας.', 'companyName');
  if (vat.length > 0 && (vat.length !== 9 || !/^\d{9}$/.test(vat))) {
    apiFail(400, 'Το ΑΦΜ, αν δηλωθεί, πρέπει να αποτελείται από 9 ψηφία.', 'vat');
  }
  if (!sector.trim()) apiFail(400, 'Επιλέξτε κατηγορία δραστηριότητας.', 'sector');
  if (!testEmailAddress(email)) apiFail(400, 'Συμπληρώστε έγκυρο εταιρικό email.', 'email');
  if (phone.replace(/\D/g, '').length < 10) apiFail(400, 'Συμπληρώστε έγκυρο τηλέφωνο επικοινωνίας.', 'phone');
  if (contactName.length < 3) apiFail(400, 'Συμπληρώστε τον υπεύθυνο επικοινωνίας.', 'contactName');
  if (password.length < 8) apiFail(400, 'Ο κωδικός πρόσβασης πρέπει να έχει τουλάχιστον 8 χαρακτήρες.', 'password');

  const db = getDb();
  const { data: existingEmail, error: emailCheckError } = await db.from('profiles').select('id').eq('email', email).maybeSingle();
  if (emailCheckError) throwDb(emailCheckError, 'register-email-check');
  if (existingEmail) apiFail(409, 'Υπάρχει ήδη λογαριασμός με αυτό το email.', 'email');
  if (vat.length > 0) {
    const { data: existingVat, error: vatCheckError } = await db.from('profiles').select('id').eq('vat_number', vat).maybeSingle();
    if (vatCheckError) throwDb(vatCheckError, 'register-vat-check');
    if (existingVat) apiFail(409, 'Υπάρχει ήδη εγγεγραμμένη εταιρεία με αυτό το ΑΦΜ.', 'vat');
  }

  const salt = randomBytes(16);
  const hash = await derivePasswordHash(password, salt);
  const { data: inserted, error: insertError } = await db.from('profiles').insert({
    email,
    password_salt: bytesToBase64(salt),
    password_hash: bytesToBase64(hash),
    company_name: companyName,
    vat_number: vat.length > 0 ? vat : null,
    sector,
    city: '',
    phone,
    contact_name: contactName,
    description,
    verified: false,
  }).select('*').single();
  if (insertError) {
    if (isUniqueViolation(insertError)) {
      const detail = `${insertError.message ?? ''} ${insertError.details ?? ''}`.toLowerCase();
      if (detail.includes('vat')) apiFail(409, 'Υπάρχει ήδη εγγεγραμμένη εταιρεία με αυτό το ΑΦΜ.', 'vat');
      apiFail(409, 'Υπάρχει ήδη λογαριασμός με αυτό το email.', 'email');
    }
    throwDb(insertError, 'register-insert', 'Δεν ήταν δυνατή η δημιουργία του λογαριασμού.');
  }
  if (!inserted) apiFail(500, 'Δεν ήταν δυνατή η δημιουργία του λογαριασμού.');
  const profile = inserted as unknown as ProfileRow;
  const verification = await setVerificationCode(db, Number(profile.id), email, companyName);
  const payload: JsonObject = {
    ok: true,
    requiresVerification: true,
    email,
    emailSent: verification.sent,
    verificationExpiresAt: verification.expiresAt,
    message: 'Ο λογαριασμός δημιουργήθηκε. Ελέγξτε το email σας για τον 6ψήφιο κωδικό επαλήθευσης.',
    ...verificationExtras(verification.code, verification.sent),
  };
  return jsonResponse(payload, 201);
}

async function handleVerifyEmail(request: Request): Promise<Response> {
  const body = await requireJsonBody(request);
  const email = bodyString(body, 'email').toLowerCase();
  const code = bodyString(body, 'code').replace(/\s/g, '');
  if (!testEmailAddress(email)) apiFail(400, 'Συμπληρώστε έγκυρο εταιρικό email.', 'email');
  if (!/^\d{6}$/.test(code)) apiFail(400, 'Ο κωδικός επαλήθευσης πρέπει να έχει 6 ψηφία.', 'code');
  const db = getDb();
  const profile = await fetchProfileByEmail(db, email);
  if (!profile) apiFail(400, 'Δεν βρέθηκε λογαριασμός με αυτό το email.', 'email');
  if (profile.verified) {
    return jsonResponse({ ok: true, alreadyVerified: true, message: 'Το email είναι ήδη επαληθευμένο. Μπορείτε να συνδεθείτε.' });
  }
  if (!profile.verification_code_hash || !profile.verification_salt || !profile.verification_expires_at) {
    apiFail(400, 'Δεν υπάρχει ενεργός κωδικός. Ζητήστε νέο κωδικό επαλήθευσης.', 'code');
  }
  if (toMillis(profile.verification_expires_at) <= Date.now()) {
    apiFail(400, 'Ο κωδικός έχει λήξει. Ζητήστε νέο κωδικό επαλήθευσης.', 'code');
  }
  if (Number(profile.verification_attempts) >= VERIFICATION_MAX_ATTEMPTS) {
    apiFail(429, 'Πολλές αποτυχημένες προσπάθειες. Ζητήστε νέο κωδικό επαλήθευσης.', 'code');
  }
  const valid = await testPasswordHash(code, str(profile.verification_salt), str(profile.verification_code_hash));
  if (!valid) {
    const { error: attemptError } = await db.from('profiles')
      .update({ verification_attempts: Number(profile.verification_attempts) + 1 })
      .eq('id', profile.id);
    if (attemptError) throwDb(attemptError, 'verify-attempt');
    apiFail(400, 'Ο κωδικός επαλήθευσης δεν είναι σωστός.', 'code');
  }
  const nowIso = new Date().toISOString();
  const { data: updated, error: updateError } = await db.from('profiles').update({
    verified: true,
    email_verified_at: nowIso,
    verification_salt: null,
    verification_code_hash: null,
    verification_expires_at: null,
    verification_attempts: 0,
    verification_sent_at: null,
    updated_at: nowIso,
  }).eq('id', profile.id).select('*').single();
  if (updateError || !updated) throwDb(updateError ?? new Error('Profile update returned no row.'), 'verify-update');
  const updatedProfile = updated as unknown as ProfileRow;
  const session = await createSession(db, Number(updatedProfile.id));
  return jsonResponse(
    { ok: true, profile: toProfileDto(updatedProfile), message: 'Το email επαληθεύτηκε και η σύνδεση ολοκληρώθηκε.' },
    200,
    { 'Set-Cookie': sessionCookie(session.token) },
  );
}

async function handleResendVerification(request: Request): Promise<Response> {
  const body = await requireJsonBody(request);
  const email = bodyString(body, 'email').toLowerCase();
  if (!testEmailAddress(email)) apiFail(400, 'Συμπληρώστε έγκυρο εταιρικό email.', 'email');
  const db = getDb();
  const profile = await fetchProfileByEmail(db, email);
  if (!profile) apiFail(400, 'Δεν βρέθηκε λογαριασμός με αυτό το email.', 'email');
  if (profile.verified) {
    return jsonResponse({ ok: true, alreadyVerified: true, message: 'Το email είναι ήδη επαληθευμένο.' });
  }
  if (profile.verification_sent_at) {
    const elapsedSeconds = (Date.now() - toMillis(profile.verification_sent_at)) / 1000;
    if (elapsedSeconds < VERIFICATION_RESEND_SECONDS) {
      const retryAfter = Math.ceil(VERIFICATION_RESEND_SECONDS - elapsedSeconds);
      throw new ApiFailure(
        429,
        `Περιμένετε ${retryAfter} δευτερόλεπτα πριν ζητήσετε νέο κωδικό.`,
        { code: 'RESEND_TOO_SOON', retryAfter },
      );
    }
  }
  const verification = await setVerificationCode(db, Number(profile.id), email, str(profile.company_name));
  const payload: JsonObject = {
    ok: true,
    email,
    emailSent: verification.sent,
    verificationExpiresAt: verification.expiresAt,
    message: 'Στάλθηκε νέος κωδικός επαλήθευσης.',
    ...verificationExtras(verification.code, verification.sent),
  };
  return jsonResponse(payload, 200);
}

async function handleLogout(request: Request): Promise<Response> {
  const token = getCookieValue(request, SESSION_COOKIE);
  if (token) {
    const db = getDb();
    const tokenHash = await sha256Hex(token);
    const { data, error } = await db.from('sessions').delete().eq('token_hash', tokenHash).select('profile_id');
    if (error) {
      console.error('[db:logout]', error);
    } else if (Array.isArray(data) && data.length > 0) {
      await deleteProfileEditTokens(db, Number((data[0] as { profile_id: number }).profile_id)).catch((deleteError) => {
        console.error('[db:logout-edit-tokens]', deleteError);
      });
    }
  }
  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
}

// ---------------------------------------------------------------------------
// Route handlers: profile, edits and dashboard offers
// ---------------------------------------------------------------------------

async function handleProfileGet(request: Request): Promise<Response> {
  const auth = await requireAuth(request);
  return jsonResponse({ ok: true, profile: auth.dto });
}

async function handleProfileUnlock(request: Request): Promise<Response> {
  const auth = await requireAuth(request);
  const body = await requireJsonBody(request);
  const password = bodyRawString(body, 'password');
  if (!password.trim()) apiFail(400, 'Συμπληρώστε τον κωδικό πρόσβασης.', 'password');
  const db = getDb();
  const profile = await fetchProfileById(db, Number(auth.row.id));
  if (!profile) apiFail(401, 'Το προφίλ δεν βρέθηκε.');
  const valid = await testPasswordHash(password, str(profile.password_salt), str(profile.password_hash));
  if (!valid) {
    await new Promise<void>((resolve) => setTimeout(resolve, 350));
    apiFail(403, 'Ο κωδικός πρόσβασης δεν είναι σωστός.', 'password');
  }
  const edit = await createEditToken(db, Number(profile.id));
  return jsonResponse({
    ok: true,
    editToken: edit.token,
    expiresAt: edit.expiresAt,
    message: 'Η επεξεργασία ξεκλείδωσε.',
  });
}

async function handleProfileLock(request: Request): Promise<Response> {
  const auth = await requireAuth(request);
  const editToken = (request.headers.get('x-edit-token') ?? '').trim();
  if (editToken) {
    const db = getDb();
    const tokenHash = await sha256Hex(editToken);
    const { error } = await db.from('profile_edit_tokens').delete()
      .eq('token_hash', tokenHash)
      .eq('profile_id', auth.row.id);
    if (error) throwDb(error, 'edit-token-lock');
  }
  return jsonResponse({ ok: true });
}

async function handleProfileUpdate(request: Request): Promise<Response> {
  const auth = await requireAuth(request);
  const body = await requireJsonBody(request);

  const companyName = bodyString(body, 'companyName');
  const sector = bodyString(body, 'sector');
  const city = bodyString(body, 'city');
  const phone = bodyString(body, 'phone');
  const contactName = bodyString(body, 'contactName');
  const description = bodyString(body, 'description');
  const vat = bodyString(body, 'vat').replace(/\D/g, '');
  const removePhoto = bodyBool(body, 'removePhoto');

  if (companyName.length < 3) apiFail(400, 'Η επωνυμία πρέπει να έχει τουλάχιστον 3 χαρακτήρες.', 'companyName');
  if (!sector.trim()) apiFail(400, 'Επιλέξτε κατηγορία δραστηριότητας.', 'sector');
  if (phone.replace(/\D/g, '').length < 10) apiFail(400, 'Συμπληρώστε έγκυρο τηλέφωνο επικοινωνίας.', 'phone');
  if (contactName.length < 3) apiFail(400, 'Συμπληρώστε τον υπεύθυνο επικοινωνίας.', 'contactName');
  if (description.length > 1200) apiFail(400, 'Η περιγραφή δεν μπορεί να ξεπερνά τους 1.200 χαρακτήρες.', 'description');
  if (vat.length > 0 && (vat.length !== 9 || !/^\d{9}$/.test(vat))) {
    apiFail(400, 'Το ΑΦΜ, αν δηλωθεί, πρέπει να αποτελείται από 9 ψηφία.', 'vat');
  }

  const photoPayload = bodyString(body, 'photo');
  let newPhotoBytes: Uint8Array | null = null;
  let newPhotoContentType = '';
  if (photoPayload) {
    const decoded = decodePhotoDataUrl(photoPayload);
    if (!decoded) apiFail(400, 'Η φωτογραφία πρέπει να είναι JPG, PNG ή WebP.', 'photo');
    newPhotoContentType = decoded.contentType;
    try {
      newPhotoBytes = base64ToBytes(decoded.base64);
    } catch (_error) {
      apiFail(400, 'Η φωτογραφία δεν είναι έγκυρη.', 'photo');
    }
    if (!newPhotoBytes) apiFail(400, 'Η φωτογραφία δεν είναι έγκυρη.', 'photo');
    if (newPhotoBytes.length > MAX_PHOTO_BYTES) {
      apiFail(400, 'Η φωτογραφία δεν μπορεί να ξεπερνά το 1,2 MB.', 'photo');
    }
    if (!testImageSignature(newPhotoBytes, newPhotoContentType)) {
      apiFail(400, 'Το αρχείο δεν είναι έγκυρη εικόνα JPG, PNG ή WebP.', 'photo');
    }
  }

  const db = getDb();
  const editToken = request.headers.get('x-edit-token') ?? '';
  const editProfileId = await getEditTokenProfileId(db, editToken);
  if (editProfileId !== Number(auth.row.id)) {
    apiFail(403, 'Το προφίλ είναι κλειδωμένο. Επιβεβαιώστε τον κωδικό πρόσβασης για να συνεχίσετε.', 'editToken');
  }

  if (vat.length > 0) {
    const { count, error } = await db.from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('vat_number', vat)
      .neq('id', auth.row.id);
    if (error) throwDb(error, 'profile-vat-check');
    if ((count ?? 0) > 0) apiFail(409, 'Υπάρχει ήδη εγγεγραμμένη εταιρεία με αυτό το ΑΦΜ.', 'vat');
  }

  const oldPhotoPath = auth.row.photo_path ?? '';
  const nowIso = new Date().toISOString();
  let newPhotoPath = '';
  if (newPhotoBytes) {
    const extension = IMAGE_EXTENSIONS[newPhotoContentType] ?? 'jpg';
    newPhotoPath = `${auth.row.id}/${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await db.storage.from(BUCKET_PROFILE_PHOTOS).upload(newPhotoPath, newPhotoBytes, {
      contentType: newPhotoContentType,
      cacheControl: '3600',
      upsert: false,
    });
    if (uploadError) {
      console.error('[storage:profile-photo-upload]', uploadError);
      apiFail(500, 'Δεν ήταν δυνατή η μεταφόρτωση της φωτογραφίας.');
    }
  }

  const updates: Record<string, unknown> = {
    company_name: companyName,
    sector,
    city,
    phone,
    contact_name: contactName,
    description,
    vat_number: vat.length > 0 ? vat : null,
    updated_at: nowIso,
  };
  if (newPhotoPath) {
    updates.photo_path = newPhotoPath;
    updates.photo_content_type = newPhotoContentType;
    updates.photo_updated_at = nowIso;
  } else if (removePhoto) {
    updates.photo_path = null;
    updates.photo_content_type = null;
    updates.photo_updated_at = nowIso;
  }

  const { data: updated, error: updateError } = await db.from('profiles').update(updates)
    .eq('id', auth.row.id)
    .select('*')
    .single();
  if (updateError || !updated) {
    if (newPhotoPath) await removeStorageObjects(BUCKET_PROFILE_PHOTOS, [newPhotoPath]);
    if (updateError && isUniqueViolation(updateError)) {
      apiFail(409, 'Υπάρχει ήδη εγγεγραμμένη εταιρεία με αυτό το ΑΦΜ.', 'vat');
    }
    throwDb(updateError ?? new Error('Profile update returned no row.'), 'profile-update');
  }
  if (oldPhotoPath && oldPhotoPath !== newPhotoPath) {
    await removeStorageObjects(BUCKET_PROFILE_PHOTOS, [oldPhotoPath]);
  }
  return jsonResponse({
    ok: true,
    profile: toProfileDto(updated as unknown as ProfileRow),
    message: 'Το προφίλ ενημερώθηκε.',
  });
}

async function handleProfileOffers(request: Request): Promise<Response> {
  const auth = await requireAuth(request);
  const db = getDb();
  const currentId = Number(auth.row.id);

  const { data: myProjectData, error: myProjectError } = await db.from('projects')
    .select('*')
    .eq('profile_id', currentId)
    .order('posted_at', { ascending: false });
  if (myProjectError) throwDb(myProjectError, 'profile-projects');
  const myProjectRows = (myProjectData ?? []) as unknown as ProjectRow[];
  const myProjectDtos = await loadProjectDtos(db, myProjectRows, new Map([[currentId, auth.row]]));
  const projectRefById = new Map(myProjectRows.map((project) => [Number(project.id), str(project.reference)]));

  const myProjectIds = myProjectRows.map((project) => Number(project.id));
  let receivedRows: ProjectOfferRow[] = [];
  if (myProjectIds.length > 0) {
    const { data, error } = await db.from('project_offers')
      .select('*')
      .in('project_id', myProjectIds)
      .order('price', { ascending: true })
      .order('updated_at', { ascending: false });
    if (error) throwDb(error, 'received-offers');
    receivedRows = (data ?? []) as unknown as ProjectOfferRow[];
  }
  const offererIds = [...new Set(receivedRows.map((offer) => Number(offer.profile_id)))];
  const offererMap = new Map<number, ProfileRow>();
  if (offererIds.length > 0) {
    const { data, error } = await db.from('profiles').select('*').in('id', offererIds);
    if (error) throwDb(error, 'offerer-profiles');
    for (const profile of (data ?? []) as unknown as ProfileRow[]) offererMap.set(Number(profile.id), profile);
  }
  const receivedByProject = new Map<number, JsonObject[]>();
  for (const offer of receivedRows) {
    const offerer = offererMap.get(Number(offer.profile_id));
    if (!offerer) continue;
    const offerDto: JsonObject = {
      id: str(offer.reference),
      projectId: projectRefById.get(Number(offer.project_id)) ?? '',
      price: Number(offer.price),
      weeks: Number(offer.delivery_weeks),
      note: str(offer.note),
      cert: Boolean(offer.certified),
      createdAt: toIso(offer.created_at),
      updatedAt: toIso(offer.updated_at),
      company: {
        ...toProjectCompanyDto(offerer),
        contactName: str(offerer.contact_name),
        email: str(offerer.email),
        phone: str(offerer.phone),
      },
    };
    const key = Number(offer.project_id);
    const list = receivedByProject.get(key) ?? [];
    list.push(offerDto);
    receivedByProject.set(key, list);
  }
  let receivedTotal = 0;
  for (let index = 0; index < myProjectRows.length; index += 1) {
    const list = receivedByProject.get(Number(myProjectRows[index].id)) ?? [];
    receivedTotal += list.length;
    myProjectDtos[index].receivedOffers = list;
  }

  const { data: sentData, error: sentError } = await db.from('project_offers')
    .select('*')
    .eq('profile_id', currentId)
    .order('updated_at', { ascending: false });
  if (sentError) throwDb(sentError, 'sent-offers');
  const sentRows = (sentData ?? []) as unknown as ProjectOfferRow[];
  const sentProjectIds = [...new Set(sentRows.map((offer) => Number(offer.project_id)))];
  const sentProjectMap = new Map<number, ProjectRow>();
  const sentOwnerMap = new Map<number, ProfileRow>();
  if (sentProjectIds.length > 0) {
    const { data: projectData, error: projectError } = await db.from('projects').select('*').in('id', sentProjectIds);
    if (projectError) throwDb(projectError, 'sent-offer-projects');
    const sentProjects = (projectData ?? []) as unknown as ProjectRow[];
    for (const project of sentProjects) sentProjectMap.set(Number(project.id), project);
    const ownerIds = [...new Set(sentProjects.map((project) => Number(project.profile_id)))];
    if (ownerIds.length > 0) {
      const { data: ownerData, error: ownerError } = await db.from('profiles').select('*').in('id', ownerIds);
      if (ownerError) throwDb(ownerError, 'sent-offer-owners');
      for (const owner of (ownerData ?? []) as unknown as ProfileRow[]) sentOwnerMap.set(Number(owner.id), owner);
    }
  }
  const sentOffers: JsonObject[] = [];
  for (const offer of sentRows) {
    const project = sentProjectMap.get(Number(offer.project_id));
    if (!project) continue;
    const owner = sentOwnerMap.get(Number(project.profile_id));
    if (!owner) continue;
    sentOffers.push({
      id: str(offer.reference),
      projectId: str(project.reference),
      price: Number(offer.price),
      weeks: Number(offer.delivery_weeks),
      note: str(offer.note),
      cert: Boolean(offer.certified),
      createdAt: toIso(offer.created_at),
      updatedAt: toIso(offer.updated_at),
      project: {
        id: str(project.reference),
        title: str(project.title),
        category: str(project.category),
        location: str(project.location),
        budgetMin: Number(project.budget_min),
        budgetMax: Number(project.budget_max),
        ownerName: str(owner.company_name),
        ownerCity: str(owner.city),
      },
    });
  }

  return jsonResponse({
    ok: true,
    myProjects: myProjectDtos,
    sentOffers,
    stats: {
      projects: myProjectDtos.length,
      receivedOffers: receivedTotal,
      sentOffers: sentOffers.length,
    },
  });
}

// Private messages. Only the other participant is supplied by the client.
async function handleChatInbox(request: Request): Promise<Response> {
  const { row } = await requireAuth(request);
  const db = getDb();
  const chats: JsonObject[] = [];
  const pageSize = 200;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db.from('chat_inbox').select('*')
      .eq('viewer_id', row.id).order('last_id', { ascending: false }).range(offset, offset + pageSize - 1);
    if (error) throwDb(error, 'chat-inbox');
    for (const peer of data ?? []) {
      chats.push({
        profileId: Number(peer.id), name: str(peer.company_name),
        initials: getCompanyInitials(peer.company_name), photoUrl: profilePhotoUrl(peer),
        preview: str(peer.preview), mine: peer.mine, updatedAt: toIso(peer.created_at),
        unread: Number(peer.unread_count),
      });
    }
    if (!data || data.length < pageSize) break;
  }
  return jsonResponse({ ok: true, chats });
}

function chatMessageDto(message: JsonObject, me: number): JsonObject {
  const mine = Number(message.sender_id) === me;
  return {
    id: Number(message.id), mine, text: str(message.body),
    createdAt: toIso(message.created_at), unread: !mine && !message.read_at,
  };
}

async function handleChat(request: Request, peer: number, markRead: boolean): Promise<Response> {
  const { row } = await requireAuth(request);
  const me = Number(row.id);
  if (!Number.isSafeInteger(peer) || peer < 1 || peer === me) apiFail(400, 'Μη έγκυρος παραλήπτης.');
  const db = getDb();
  if (request.method === 'POST') {
    const body = await readJsonBody(request, 16384);
    if (markRead) {
      const through = Number(body?.through);
      if (!Number.isSafeInteger(through) || through < 1) apiFail(400, 'Μη έγκυρο μήνυμα.');
      const { error } = await db.from('chat_messages').update({ read_at: new Date().toISOString() })
        .eq('sender_id', peer).eq('recipient_id', me).is('read_at', null).lte('id', through);
      if (error) throwDb(error, 'chat-read');
      return jsonResponse({ ok: true });
    }
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 2000 || text.includes('\0')) apiFail(400, 'Γράψτε μήνυμα έως 2.000 χαρακτήρες.');
    const { data: target, error: targetError } = await db.from('profiles')
      .select('id').eq('id', peer).eq('verified', true).maybeSingle();
    if (targetError) throwDb(targetError, 'chat-recipient');
    if (!target) apiFail(404, 'Η επιχείρηση δεν είναι διαθέσιμη.');
    const { data, error } = await db.from('chat_messages')
      .insert({ sender_id: me, recipient_id: peer, body: text }).select('*').single();
    if (error) throwDb(error, 'chat-send');
    return jsonResponse({ ok: true, message: chatMessageDto(data, me) }, 201);
  }

  const params = new URL(request.url).searchParams;
  const before = Number(params.get('before'));
  const after = Number(params.get('after'));
  if (![before, after].every((n) => Number.isSafeInteger(n) && n >= 0) || (before && after)) {
    apiFail(400, 'Μη έγκυρο όριο μηνυμάτων.');
  }
  let query = db.from('chat_messages').select('*')
    .or(`and(sender_id.eq.${me},recipient_id.eq.${peer}),and(sender_id.eq.${peer},recipient_id.eq.${me})`);
  if (before) query = query.lt('id', before);
  if (after) query = query.gt('id', after);
  const { data, error } = await query.order('id', { ascending: Boolean(after) }).limit(51);
  if (error) throwDb(error, 'chat-history');
  const messages = (data ?? []).slice(0, 50).map((message) => chatMessageDto(message, me));
  if (!after) messages.reverse();
  return jsonResponse({ ok: true, messages, hasMore: (data?.length ?? 0) > 50 });
}

async function handleProfilePhoto(request: Request, match: RegExpExecArray): Promise<Response> {
  await requireAuth(request);
  const profileId = Number(match[1]);
  const db = getDb();
  const { data, error } = await db.from('profiles').select('photo_path').eq('id', profileId).maybeSingle();
  if (error) throwDb(error, 'profile-photo-redirect');
  const photoPath = data ? str((data as { photo_path?: string | null }).photo_path) : '';
  if (!photoPath) return apiErrorResponse(404, 'Η φωτογραφία δεν βρέθηκε.');
  const { data: photo, error: downloadError } = await db.storage.from(BUCKET_PROFILE_PHOTOS).download(photoPath);
  if (downloadError || !photo) return apiErrorResponse(404, 'Η φωτογραφία δεν βρέθηκε.');
  return new Response(photo, {
    headers: {
      'Content-Type': photo.type,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

// ---------------------------------------------------------------------------
// Route handlers: projects, photos, attachments and offers
// ---------------------------------------------------------------------------

async function handleProjectsList(request: Request): Promise<Response> {
  const db = getDb();
  const auth = await getAuthContext(request);
  const { data, error } = await db.from('projects').select('*').order('posted_at', { ascending: false });
  if (error) throwDb(error, 'projects-list');
  const projects = (data ?? []) as unknown as ProjectRow[];
  const ownerIds = [...new Set(projects.map((project) => Number(project.profile_id)))];
  let profiles: Map<number, ProfileRow> | undefined;
  if (auth && ownerIds.length) {
    const { data: owners, error: ownerError } = await db.from('profiles')
      .select('id,company_name,sector,city,vat_number,verified,photo_path,photo_updated_at,description,created_at')
      .in('id', ownerIds);
    if (ownerError) throwDb(ownerError, 'project-owners');
    profiles = new Map(((owners ?? []) as ProfileRow[]).map((profile) => [Number(profile.id), profile]));
  }
  const dtos = await loadProjectDtos(db, projects, profiles);
  return jsonResponse({ ok: true, projects: dtos, companyCount: ownerIds.length });
}

async function handleProjectCreate(request: Request): Promise<Response> {
  const auth = await requireAuth(request, 'Απαιτείται σύνδεση για τη δημοσίευση έργου.');
  const body = await requireJsonBody(request);
  const title = bodyString(body, 'title');
  const category = bodyString(body, 'category').toLowerCase();
  const location = bodyString(body, 'location');
  const description = bodyString(body, 'description');
  const materials = bodyString(body, 'materials');
  const budgetMin = bodyInt(body, 'budgetMin');
  const budgetMax = bodyInt(body, 'budgetMax');
  const eco = bodyBool(body, 'eco');
  const deadlineRaw = bodyString(body, 'deadline');
  const deadlineDate = parseDeliveryDate(deadlineRaw);

  if (title.length < 8 || title.length > 160) apiFail(400, 'Ο τίτλος πρέπει να έχει από 8 έως 160 χαρακτήρες.', 'title');
  if (!VALID_CATEGORIES.has(category)) apiFail(400, 'Επιλέξτε έγκυρη κατηγορία έργου.', 'category');
  if (!location.trim() || location.length > 80) apiFail(400, 'Επιλέξτε περιοχή έργου.', 'location');
  if (description.length < 60 || description.length > 1200) {
    apiFail(400, 'Η περιγραφή πρέπει να έχει από 60 έως 1.200 χαρακτήρες.', 'description');
  }
  if (materials.length > 180) apiFail(400, 'Τα υλικά δεν μπορούν να ξεπερνούν τους 180 χαρακτήρες.', 'materials');
  if (budgetMin <= 0 || budgetMax <= 0 || budgetMax < budgetMin) {
    apiFail(400, 'Συμπληρώστε έγκυρο εύρος budget.', 'budget');
  }
  if (!deadlineDate || deadlineDate < todayInAthens()) {
    apiFail(400, 'Επιλέξτε μελλοντική προθεσμία παράδοσης.', 'deadline');
  }

  const legacyAttachments: JsonObject[] = [];
  if (body.attachments !== undefined && body.attachments !== null) {
    const incoming = Array.isArray(body.attachments) ? body.attachments : [body.attachments];
    if (incoming.length > MAX_PROJECT_ATTACHMENTS) {
      apiFail(400, 'Μπορείτε να επισυνάψετε έως 8 αρχεία.');
    }
    for (const item of incoming) {
      if (item === null || item === undefined || typeof item !== 'object') continue;
      const record = item as JsonObject;
      let name = trimmed(record.name);
      if (!name) continue;
      if (name.length > 140) name = name.slice(0, 140);
      let size = trimmed(record.size);
      if (size.length > 20) size = size.slice(0, 20);
      legacyAttachments.push({ name, size });
    }
  }

  const db = getDb();
  const currentId = Number(auth.row.id);
  let projectRow: ProjectRow | null = null;
  let lastInsertError: unknown = null;
  for (let attempt = 0; attempt < 3 && !projectRow; attempt += 1) {
    const reference = await uniqueReference(db, 'projects', 'ER');
    const { data, error } = await db.from('projects').insert({
      reference,
      profile_id: currentId,
      title,
      category,
      description,
      materials,
      budget_min: budgetMin,
      budget_max: budgetMax,
      delivery_date: deadlineDate,
      location,
      eco,
      attachments: legacyAttachments.length > 0 ? legacyAttachments : null,
    }).select('*').single();
    if (error) {
      lastInsertError = error;
      if (isUniqueViolation(error)) continue;
      throwDb(error, 'project-create', 'Δεν ήταν δυνατή η δημοσίευση του έργου.');
    }
    projectRow = (data as unknown as ProjectRow | null) ?? null;
  }
  if (!projectRow) {
    throwDb(lastInsertError ?? new Error('Project insert returned no row.'), 'project-create', 'Δεν ήταν δυνατή η δημοσίευση του έργου.');
  }
  const dtos = await loadProjectDtos(db, [projectRow], new Map([[currentId, auth.row]]));
  return jsonResponse({ ok: true, project: dtos[0], message: 'Το έργο δημοσιεύθηκε.' }, 201);
}

async function handleProjectPhotoUpload(request: Request, match: RegExpExecArray): Promise<Response> {
  const projectId = Number(match[1]);
  const auth = await requireAuth(request);
  let body: JsonObject | null;
  try {
    body = await readJsonBody(request, MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof BodyTooLargeError) apiFail(400, 'Η φωτογραφία είναι πολύ μεγάλη ή μη έγκυρη.');
    throw error;
  }
  if (!body) apiFail(400, 'Η φωτογραφία είναι πολύ μεγάλη ή μη έγκυρη.');
  const db = getDb();
  const { data: projectData, error: projectError } = await db.from('projects')
    .select('id, profile_id').eq('id', projectId).maybeSingle();
  if (projectError) throwDb(projectError, 'project-photo-owner');
  if (!projectData) apiFail(404, 'Η αγγελία δεν βρέθηκε.');
  if (Number((projectData as { profile_id: number }).profile_id) !== Number(auth.row.id)) {
    apiFail(403, 'Μπορείτε να προσθέσετε φωτογραφίες μόνο σε δική σας αγγελία.');
  }
  const { count, error: countError } = await db.from('project_photos')
    .select('id', { count: 'exact', head: true }).eq('project_id', projectId);
  if (countError) throwDb(countError, 'project-photo-count');
  const existingCount = Number(count ?? 0);
  if (existingCount >= MAX_PROJECT_PHOTOS) {
    apiFail(400, `Μπορείτε να προσθέσετε έως ${MAX_PROJECT_PHOTOS} φωτογραφίες.`);
  }

  const dataUrl = bodyRawString(body, 'dataUrl');
  const decoded = decodePhotoDataUrl(dataUrl);
  if (!decoded) apiFail(400, 'Η φωτογραφία πρέπει να είναι JPG, PNG ή WebP.', 'photo');
  let photoBytes: Uint8Array;
  try {
    photoBytes = base64ToBytes(decoded.base64);
  } catch (_error) {
    apiFail(400, 'Η φωτογραφία δεν είναι έγκυρη.', 'photo');
  }
  if (photoBytes.length === 0 || photoBytes.length > MAX_PROJECT_PHOTO_BYTES) {
    apiFail(400, 'Η φωτογραφία δεν μπορεί να ξεπερνά τα 2 MB.', 'photo');
  }
  if (!testImageSignature(photoBytes, decoded.contentType)) {
    apiFail(400, 'Το αρχείο δεν είναι έγκυρη εικόνα JPG, PNG ή WebP.', 'photo');
  }

  const extension = IMAGE_EXTENSIONS[decoded.contentType] ?? 'jpg';
  const storagePath = `${projectId}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await db.storage.from(BUCKET_PROJECT_PHOTOS).upload(storagePath, photoBytes, {
    contentType: decoded.contentType,
    cacheControl: '3600',
    upsert: false,
  });
  if (uploadError) {
    console.error('[storage:project-photo-upload]', uploadError);
    apiFail(500, 'Δεν ήταν δυνατή η μεταφόρτωση της φωτογραφίας.');
  }
  const { data: inserted, error: insertError } = await db.from('project_photos').insert({
    project_id: projectId,
    storage_path: storagePath,
    content_type: decoded.contentType,
    sort_order: existingCount,
  }).select('id').single();
  if (insertError || !inserted) {
    await removeStorageObjects(BUCKET_PROJECT_PHOTOS, [storagePath]);
    throwDb(insertError ?? new Error('Photo insert returned no row.'), 'project-photo-insert', 'Δεν ήταν δυνατή η αποθήκευση της φωτογραφίας.');
  }
  return jsonResponse({
    ok: true,
    photo: {
      id: Number((inserted as { id: number }).id),
      url: publicStorageUrl(BUCKET_PROJECT_PHOTOS, storagePath),
    },
  }, 201);
}

async function handleProjectPhotoRedirect(_request: Request, match: RegExpExecArray): Promise<Response> {
  const photoId = Number(match[1]);
  const db = getDb();
  const { data, error } = await db.from('project_photos').select('storage_path').eq('id', photoId).maybeSingle();
  if (error) throwDb(error, 'project-photo-redirect');
  const storagePath = data ? str((data as { storage_path?: string }).storage_path) : '';
  if (!storagePath) return apiErrorResponse(404, 'Η φωτογραφία δεν βρέθηκε.');
  return new Response(null, {
    status: 302,
    headers: {
      Location: publicStorageUrl(BUCKET_PROJECT_PHOTOS, storagePath),
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function handleAttachmentDownload(request: Request, match: RegExpExecArray): Promise<Response> {
  const projectId = Number(match[1]);
  const attachmentId = Number(match[2]);
  await requireAuth(request, 'Συνδεθείτε για να κατεβάσετε τα αρχεία της αγγελίας.');
  const db = getDb();
  const { data, error } = await db.from('project_attachments')
    .select('file_name, content_type, storage_path')
    .eq('id', attachmentId)
    .eq('project_id', projectId)
    .maybeSingle();
  if (error) throwDb(error, 'attachment-lookup');
  if (!data) apiFail(404, 'Το αρχείο δεν βρέθηκε.');
  const row = data as { file_name: string; content_type: string; storage_path: string };
  const { data: blob, error: downloadError } = await db.storage.from(BUCKET_PROJECT_ATTACHMENTS).download(row.storage_path);
  if (downloadError || !blob) {
    console.error('[storage:attachment-download]', downloadError);
    apiFail(404, 'Το αρχείο δεν βρέθηκε.');
  }
  const fileName = str(row.file_name) || 'archive.bin';
  const extension = attachmentExtension(fileName);
  const fallbackName = `download${extension || '.bin'}`;
  return new Response(blob, {
    status: 200,
    headers: {
      'Content-Type': normalizeContentType(row.content_type),
      'Content-Disposition': `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodeRfc5987(fileName)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function handleAttachmentSign(request: Request, match: RegExpExecArray): Promise<Response> {
  const projectId = Number(match[1]);
  const auth = await requireAuth(request);
  const body = await requireJsonBody(request, 16 * 1024);
  const db = getDb();
  const currentId = Number(auth.row.id);
  const { data: projectData, error: projectError } = await db.from('projects')
    .select('id, profile_id').eq('id', projectId).maybeSingle();
  if (projectError) throwDb(projectError, 'attachment-sign-owner');
  if (!projectData) apiFail(404, 'Η αγγελία δεν βρέθηκε.');
  if (Number((projectData as { profile_id: number }).profile_id) !== currentId) {
    apiFail(403, 'Μπορείτε να προσθέσετε αρχεία μόνο σε δική σας αγγελία.');
  }
  const { count, error: countError } = await db.from('project_attachments')
    .select('id', { count: 'exact', head: true }).eq('project_id', projectId);
  if (countError) throwDb(countError, 'attachment-sign-count');
  if (Number(count ?? 0) >= MAX_PROJECT_ATTACHMENTS) {
    apiFail(400, `Μπορείτε να επισυνάψετε έως ${MAX_PROJECT_ATTACHMENTS} αρχεία.`);
  }

  let fileName = bodyString(body, 'name');
  if (!fileName) apiFail(400, 'Το όνομα αρχείου είναι υποχρεωτικό.', 'file');
  if (fileName.length > 140) fileName = fileName.slice(0, 140);
  const extension = attachmentExtension(fileName);
  if (!extension) apiFail(400, 'Ο τύπος αρχείου δεν υποστηρίζεται.', 'file');
  const contentType = normalizeContentType(bodyString(body, 'contentType'));
  const bytes = bodyInt(body, 'bytes');
  if (bytes <= 0) apiFail(400, 'Το αρχείο είναι κενό.', 'file');
  if (bytes > MAX_PROJECT_ATTACHMENT_BYTES) apiFail(400, 'Κάθε αρχείο μπορεί να είναι έως 15 MB.', 'file');

  const storagePath = `${projectId}/${crypto.randomUUID()}${extension}`;
  const { data, error } = await db.storage.from(BUCKET_PROJECT_ATTACHMENTS).createSignedUploadUrl(storagePath);
  if (error || !data) {
    console.error('[storage:attachment-sign]', error);
    apiFail(500, 'Δεν ήταν δυνατή η προετοιμασία της μεταφόρτωσης.');
  }
  return jsonResponse({
    ok: true,
    upload: {
      url: data.signedUrl,
      path: data.path || storagePath,
      token: data.token,
      contentType,
      expiresIn: 7200,
    },
  });
}

async function handleAttachmentFinalize(request: Request, match: RegExpExecArray): Promise<Response> {
  const projectId = Number(match[1]);
  const auth = await requireAuth(request);
  const body = await requireJsonBody(request, 16 * 1024);
  const db = getDb();
  const currentId = Number(auth.row.id);
  const { data: projectData, error: projectError } = await db.from('projects')
    .select('id, profile_id').eq('id', projectId).maybeSingle();
  if (projectError) throwDb(projectError, 'attachment-finalize-owner');
  if (!projectData) apiFail(404, 'Η αγγελία δεν βρέθηκε.');
  if (Number((projectData as { profile_id: number }).profile_id) !== currentId) {
    apiFail(403, 'Μπορείτε να προσθέσετε αρχεία μόνο σε δική σας αγγελία.');
  }

  let fileName = bodyString(body, 'name');
  if (!fileName) apiFail(400, 'Το όνομα αρχείου είναι υποχρεωτικό.', 'file');
  if (fileName.length > 140) fileName = fileName.slice(0, 140);
  const extension = attachmentExtension(fileName);
  if (!extension) apiFail(400, 'Ο τύπος αρχείου δεν υποστηρίζεται.', 'file');
  const contentType = normalizeContentType(bodyString(body, 'contentType'));
  const storagePath = bodyString(body, 'path');
  const prefix = `${projectId}/`;
  const baseName = storagePath.startsWith(prefix) ? storagePath.slice(prefix.length) : '';
  const pathPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$/;
  if (!baseName || baseName.includes('/') || !pathPattern.test(baseName) || !baseName.endsWith(extension)) {
    apiFail(400, 'Μη έγκυρο αρχείο μεταφόρτωσης.', 'file');
  }

  const { data: objects, error: listError } = await db.storage.from(BUCKET_PROJECT_ATTACHMENTS)
    .list(String(projectId), { limit: 100, search: baseName });
  if (listError) {
    console.error('[storage:attachment-finalize-list]', listError);
    apiFail(500, 'Δεν ήταν δυνατή η επιβεβαίωση του αρχείου.');
  }
  const object = (objects ?? []).find((entry) => entry.name === baseName);
  if (!object) apiFail(400, 'Το αρχείο δεν μεταφορτώθηκε. Δοκιμάστε ξανά.', 'file');
  const metadata = (object as { metadata?: Record<string, unknown> | null }).metadata;
  const actualSize = Number(metadata?.size ?? Number.NaN);
  if (!Number.isFinite(actualSize) || actualSize <= 0) {
    await removeStorageObjects(BUCKET_PROJECT_ATTACHMENTS, [storagePath]);
    apiFail(400, 'Το αρχείο είναι κενό.', 'file');
  }
  if (actualSize > MAX_PROJECT_ATTACHMENT_BYTES) {
    await removeStorageObjects(BUCKET_PROJECT_ATTACHMENTS, [storagePath]);
    apiFail(400, 'Κάθε αρχείο μπορεί να είναι έως 15 MB.', 'file');
  }

  const { count, error: countError } = await db.from('project_attachments')
    .select('id', { count: 'exact', head: true }).eq('project_id', projectId);
  if (countError) throwDb(countError, 'attachment-finalize-count');
  const existingCount = Number(count ?? 0);
  if (existingCount >= MAX_PROJECT_ATTACHMENTS) {
    await removeStorageObjects(BUCKET_PROJECT_ATTACHMENTS, [storagePath]);
    apiFail(400, `Μπορείτε να επισυνάψετε έως ${MAX_PROJECT_ATTACHMENTS} αρχεία.`);
  }

  const { data: inserted, error: insertError } = await db.from('project_attachments').insert({
    project_id: projectId,
    file_name: fileName,
    content_type: contentType,
    file_size: actualSize,
    storage_path: storagePath,
    sort_order: existingCount,
  }).select('id').single();
  if (insertError || !inserted) {
    await removeStorageObjects(BUCKET_PROJECT_ATTACHMENTS, [storagePath]);
    throwDb(insertError ?? new Error('Attachment insert returned no row.'), 'attachment-finalize-insert');
  }
  const attachmentId = Number((inserted as { id: number }).id);
  return jsonResponse({
    ok: true,
    attachment: {
      id: attachmentId,
      name: fileName,
      contentType,
      bytes: actualSize,
      size: formatFileSizeLabel(actualSize),
      url: `/api/projects/${projectId}/attachments/${attachmentId}`,
    },
  }, 201);
}

async function handleOfferSubmit(request: Request, match: RegExpExecArray): Promise<Response> {
  const projectId = Number(match[1]);
  const auth = await requireAuth(request, 'Συνδεθείτε για να υποβάλετε προσφορά.');
  const body = await requireJsonBody(request);
  const price = bodyInt(body, 'price');
  const weeks = bodyInt(body, 'weeks');
  const note = bodyString(body, 'note');
  const certified = bodyBool(body, 'cert');
  if (price < 100 || price > 100000000) apiFail(400, 'Συμπληρώστε έγκυρη τιμή προσφοράς.', 'price');
  if (weeks < 1 || weeks > 104) apiFail(400, 'Επιλέξτε έγκυρο χρόνο παράδοσης.', 'weeks');
  if (note.length < 20 || note.length > 600) {
    apiFail(400, 'Η σημείωση πρέπει να έχει από 20 έως 600 χαρακτήρες.', 'note');
  }

  const db = getDb();
  const currentId = Number(auth.row.id);
  const { data: projectData, error: projectError } = await db.from('projects')
    .select('id, profile_id, eco, reference').eq('id', projectId).maybeSingle();
  if (projectError) throwDb(projectError, 'offer-project');
  if (!projectData) apiFail(404, 'Η αγγελία δεν βρέθηκε.');
  const project = projectData as { id: number; profile_id: number; eco: boolean; reference: string };
  if (Number(project.profile_id) === currentId) {
    apiFail(400, 'Δεν μπορείτε να υποβάλετε προσφορά σε δική σας αγγελία.', 'project');
  }
  if (project.eco && !certified) {
    apiFail(400, 'Επιβεβαιώστε τη συμμόρφωση με τις Eco-Verified προδιαγραφές.', 'cert');
  }

  const { data: existingData, error: existingError } = await db.from('project_offers')
    .select('*')
    .eq('project_id', projectId)
    .eq('profile_id', currentId)
    .maybeSingle();
  if (existingError) throwDb(existingError, 'offer-existing');
  const existing = (existingData as unknown as ProjectOfferRow | null) ?? null;
  const created = !existing;
  let reference = '';
  const nowIso = new Date().toISOString();
  if (created) {
    let offerId = 0;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3 && !offerId; attempt += 1) {
      reference = await uniqueReference(db, 'project_offers', 'OF');
      const { data, error } = await db.from('project_offers').insert({
        reference,
        project_id: projectId,
        profile_id: currentId,
        price,
        delivery_weeks: weeks,
        note,
        certified,
      }).select('id').single();
      if (error) {
        lastError = error;
        if (isUniqueViolation(error)) continue;
        throwDb(error, 'offer-create');
      }
      if (data) offerId = Number((data as { id: number }).id);
    }
    if (!offerId) throwDb(lastError ?? new Error('Offer insert returned no row.'), 'offer-create');
  } else if (existing) {
    reference = str(existing.reference);
    const { error } = await db.from('project_offers').update({
      price,
      delivery_weeks: weeks,
      note,
      certified,
      updated_at: nowIso,
    }).eq('id', existing.id);
    if (error) throwDb(error, 'offer-update');
  }

  const { count, error: countError } = await db.from('project_offers')
    .select('id', { count: 'exact', head: true }).eq('project_id', projectId);
  if (countError) throwDb(countError, 'offer-count');
  const offersCount = Number(count ?? 0);
  const { error: updateProjectError } = await db.from('projects').update({ offers: offersCount }).eq('id', projectId);
  if (updateProjectError) throwDb(updateProjectError, 'offer-project-count-update');

  return jsonResponse({
    ok: true,
    offer: {
      id: reference,
      projectId: str(project.reference),
      price,
      weeks,
      note,
      cert: certified,
      updatedAt: nowIso,
    },
    offers: offersCount,
    created,
    message: created ? 'Η προσφορά σας υποβλήθηκε.' : 'Η προσφορά σας ενημερώθηκε.',
  }, created ? 201 : 200);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

function normalizeRoutePath(pathname: string): string {
  let path = pathname;
  if (/^\/functions\/v1\/api(?=\/|$)/.test(path)) {
    path = path.replace(/^\/functions\/v1\/api/, '');
  } else if (path === '/api' || path.startsWith('/api/')) {
    path = path.slice(4);
  }
  if (!path) path = '/';
  if (!path.startsWith('/')) path = `/${path}`;
  path = path.replace(/\/+$/, '');
  return path || '/';
}

async function handleRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = normalizeRoutePath(url.pathname);
  const method = request.method.toUpperCase();
  let match: RegExpExecArray | null;

  if (method === 'GET' && path === '/chats') return handleChatInbox(request);
  if ((match = /^\/chats\/(\d+)(\/read)?$/.exec(path)) &&
      (method === 'POST' || (method === 'GET' && !match[2]))) {
    return handleChat(request, Number(match[1]), Boolean(match[2]));
  }
  if (method === 'GET' && (match = /^\/profile\/photo\/(\d+)$/.exec(path))) {
    return handleProfilePhoto(request, match);
  }
  if (method === 'GET' && (match = /^\/projects\/photo\/(\d+)$/.exec(path))) {
    return handleProjectPhotoRedirect(request, match);
  }
  if (method === 'GET' && (match = /^\/projects\/(\d+)\/attachments\/(\d+)$/.exec(path))) {
    return handleAttachmentDownload(request, match);
  }
  if (method === 'POST' && (match = /^\/projects\/(\d+)\/photos$/.exec(path))) {
    return handleProjectPhotoUpload(request, match);
  }
  if (method === 'POST' && (match = /^\/projects\/(\d+)\/attachments\/sign$/.exec(path))) {
    return handleAttachmentSign(request, match);
  }
  if (method === 'POST' && (match = /^\/projects\/(\d+)\/attachments\/finalize$/.exec(path))) {
    return handleAttachmentFinalize(request, match);
  }
  if (method === 'POST' && (match = /^\/projects\/(\d+)\/offers$/.exec(path))) {
    return handleOfferSubmit(request, match);
  }

  switch (`${method} ${path}`) {
    case 'GET /health':
      return handleHealth();
    case 'GET /auth/me':
      return handleAuthMe(request);
    case 'POST /auth/login':
      return handleLogin(request);
    case 'POST /auth/register':
      return handleRegister(request);
    case 'POST /auth/verify-email':
      return handleVerifyEmail(request);
    case 'POST /auth/resend-verification':
      return handleResendVerification(request);
    case 'POST /auth/logout':
      return handleLogout(request);
    case 'GET /projects':
      return handleProjectsList(request);
    case 'POST /projects':
      return handleProjectCreate(request);
    case 'POST /profile/unlock':
      return handleProfileUnlock(request);
    case 'POST /profile/lock':
      return handleProfileLock(request);
    case 'GET /profile/offers':
      return handleProfileOffers(request);
    case 'GET /profile':
      return handleProfileGet(request);
    case 'PUT /profile':
      return handleProfileUpdate(request);
    default:
      return apiErrorResponse(404, 'Η διαδρομή δεν βρέθηκε.');
  }
}

Deno.serve(async (request) => {
  try {
    return await handleRequest(request);
  } catch (error) {
    if (error instanceof ApiFailure) {
      return jsonResponse(error.payload, error.status);
    }
    console.error('Unhandled API error:', error);
    return apiErrorResponse(500, 'Σφάλμα διακομιστή.');
  }
});
