let sessionToken: string | null = null;

export function setSessionToken(token: string | null) {
  sessionToken = token;
}

export function clearSessionToken() {
  sessionToken = null;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('x-requested-with')) {
    headers.set('x-requested-with', 'fetch');
  }
  if (sessionToken && !headers.has('authorization')) {
    headers.set('authorization', `Bearer ${sessionToken}`);
  }
  if (options.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const data = (await response.json().catch(() => ({}))) as {error?: string} & T;
  if (!response.ok) {
    throw new Error(data.error || 'The request could not be completed.');
  }
  return data;
}

export function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function formatMoney(amountMinor: number, currency = 'GBP'): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
    }).format(amountMinor / 100);
  } catch {
    return `${currency} ${(amountMinor / 100).toFixed(2)}`;
  }
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {weekday: 'short', month: 'short', day: 'numeric'});
}

export function formatTimeRange(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '';
  const opts: Intl.DateTimeFormatOptions = {hour: 'numeric', minute: '2-digit'};
  return `${start.toLocaleTimeString(undefined, opts)} – ${end.toLocaleTimeString(undefined, opts)}`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function uploadMaterialFile(params: {
  file: File;
  groupId: string;
  title: string;
  description: string;
}): Promise<{material: import('../types/portal').ClassMaterialItem}> {
  const headers = new Headers();
  headers.set('x-requested-with', 'fetch');
  if (sessionToken) {
    headers.set('authorization', `Bearer ${sessionToken}`);
  }
  headers.set('content-type', params.file.type || 'application/octet-stream');
  headers.set('x-file-name', encodeURIComponent(params.file.name));
  headers.set('x-title', encodeURIComponent(params.title.trim() || params.file.name));
  headers.set('x-description', encodeURIComponent(params.description.trim()));
  if (params.groupId) {
    headers.set('x-group-id', params.groupId);
  }

  const response = await fetch('/api/manage/materials', {
    method: 'POST',
    headers,
    body: params.file,
    credentials: 'same-origin',
  });

  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    material?: import('../types/portal').ClassMaterialItem;
  };
  if (!response.ok || !data.material) {
    throw new Error(data.error || 'Could not upload class material.');
  }
  return {material: data.material};
}

export async function downloadMaterialFile(materialId: string, fallbackFileName: string): Promise<void> {
  const info = await apiFetch<{downloadUrl: string | null; fileName?: string}>(
    `/api/materials/${materialId}/download?mode=json`,
  );
  const fileName = info.fileName || fallbackFileName || 'material';
  const safeSignedUrl = safeExternalUrl(info.downloadUrl);

  if (safeSignedUrl) {
    const anchor = document.createElement('a');
    anchor.href = safeSignedUrl;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return;
  }

  const headers = new Headers();
  headers.set('x-requested-with', 'fetch');
  if (sessionToken) {
    headers.set('authorization', `Bearer ${sessionToken}`);
  }
  const response = await fetch(`/api/materials/${materialId}/download`, {
    headers,
    credentials: 'same-origin',
  });
  if (!response.ok) {
    const errBody = (await response.json().catch(() => ({}))) as {error?: string};
    throw new Error(errBody.error || 'Could not download file.');
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
