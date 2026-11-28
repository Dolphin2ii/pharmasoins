// Windows NTFS fixed-volume, reparse-point, path-guard, and numeric-SID DACL protection helpers.
// On POSIX platforms, preserves existing mode-bit (0700/0600) and symlink checks without Windows
// calls. Never prints secret values; errors carry only the redacted field name and refusal reason.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const WIN_SYSTEM_SID = 'S-1-5-18';
export const WIN_ADMIN_SID = 'S-1-5-32-544';
export const WIN_TRUSTED_INSTALLER_SID = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464';

const RAW_DEVICE_PATH = /^(?:\\\\[?.]\\|\/\/[?.]\/)/;
const RAW_UNC_PATH = /^(?:\\\\|\/\/)/;
const WIN_ROOTED_NO_DRIVE = /^[\\/](?![\\/])/;
const WIN_DRIVE_RELATIVE = /^[A-Za-z]:(?![\\/])/;
const WIN_DRIVE_ABS = /^[A-Za-z]:[\\/]/;
const POSIX_NETWORK_PATH = /^\/(mnt|media|Volumes|net)\//i;
const SYNC_MARKERS = /(onedrive|dropbox|google\s*drive|googledrive|icloud|sharepoint)/i;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export const isWindows = () => process.platform === 'win32';

export function looksNetworkOrSynced(target) {
  const value = String(target ?? '');
  return RAW_UNC_PATH.test(value) || POSIX_NETWORK_PATH.test(value) || SYNC_MARKERS.test(value);
}

/**
 * Validate a raw path string BEFORE normalization or any filesystem call.
 * Rejects UNC paths, device/extended-length prefixes, rooted-without-drive paths, drive-relative
 * paths, control characters, relative paths, and network/sync-folder markers.
 */
export function assertSafeRawPath(rawPath, field = 'path', { allowSyncedName = false } = {}) {
  if (typeof rawPath !== 'string' || !rawPath) {
    throw new Error(`${field}-must-be-absolute`);
  }
  if (CONTROL_CHARS.test(rawPath)) {
    throw new Error(`${field}-path-invalid`);
  }
  if (RAW_DEVICE_PATH.test(rawPath)) {
    throw new Error(`${field}-device-path-refused`);
  }
  if (RAW_UNC_PATH.test(rawPath)) {
    throw new Error(`${field}-network-or-synced`);
  }
  if (isWindows()) {
    if (WIN_ROOTED_NO_DRIVE.test(rawPath) || WIN_DRIVE_RELATIVE.test(rawPath) || !WIN_DRIVE_ABS.test(rawPath)) {
      throw new Error(`${field}-must-be-absolute`);
    }
  } else {
    if (!path.isAbsolute(rawPath)) {
      throw new Error(`${field}-must-be-absolute`);
    }
    if (POSIX_NETWORK_PATH.test(rawPath)) {
      throw new Error(`${field}-network-or-synced`);
    }
  }
  if (!allowSyncedName && SYNC_MARKERS.test(rawPath)) {
    throw new Error(`${field}-network-or-synced`);
  }
  return path.normalize(rawPath);
}

function runPowerShellJson(script, payload) {
  const fullScript = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
$rawInput = [Console]::In.ReadToEnd()
$payload = if ([string]::IsNullOrWhiteSpace($rawInput)) { $null } else { $rawInput | ConvertFrom-Json }
${script}
`;
  const encoded = Buffer.from(fullScript, 'utf16le').toString('base64');
  const stdout = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', encoded],
    { encoding: 'utf8', input: JSON.stringify(payload), stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const trimmed = stdout.trim();
  return trimmed ? JSON.parse(trimmed) : null;
}

const PS_INSPECT_HELPERS = `
$runtimeIdentity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$runtimeSid = $runtimeIdentity.User.Value
$trustedSids = @($runtimeSid, '${WIN_SYSTEM_SID}', '${WIN_ADMIN_SID}')
$osTrustedSids = @($runtimeSid, '${WIN_SYSTEM_SID}', '${WIN_ADMIN_SID}', '${WIN_TRUSTED_INSTALLER_SID}')
$inheritOnlyFlag = [System.Security.AccessControl.PropagationFlags]::InheritOnly
$allowType = [System.Security.AccessControl.AccessControlType]::Allow
$secSections = [System.Security.AccessControl.AccessControlSections]::Owner -bor [System.Security.AccessControl.AccessControlSections]::Access

function Expand-WinRights([object]$rawRights) {
  $bytes = [BitConverter]::GetBytes([int]$rawRights)
  $u = [int64][BitConverter]::ToUInt32($bytes, 0)
  if (($u -band [int64]0x10000000) -ne 0) { $u = $u -bor [int64]0x001f01ff }
  if (($u -band [int64]2147483648) -ne 0) { $u = $u -bor [int64]0x00120089 }
  if (($u -band [int64]0x40000000) -ne 0) { $u = $u -bor [int64]0x00120116 }
  if (($u -band [int64]0x20000000) -ne 0) { $u = $u -bor [int64]0x001200a0 }
  return $u
}

function Get-AclObject([string]$targetPath, [bool]$isDir) {
  try {
    if ($isDir) {
      return [System.IO.DirectoryInfo]::new($targetPath).GetAccessControl($secSections)
    }
    return [System.IO.FileInfo]::new($targetPath).GetAccessControl($secSections)
  } catch {
    return $null
  }
}

function Normalize-WinParentInput([string]$pathVal) {
  if ([string]::IsNullOrEmpty($pathVal)) { return $pathVal }
  $root = [System.IO.Path]::GetPathRoot($pathVal)
  if (-not [string]::IsNullOrEmpty($root) -and $pathVal.Length -le $root.Length) {
    return $root
  }
  return $pathVal.TrimEnd('\\', '/')
}

function Test-ParentChain([string]$boundaryDir, [string]$field, [bool]$includeSelf = $false) {
  $norm = Normalize-WinParentInput $boundaryDir
  $p = if ($includeSelf) { $norm } else { [System.IO.Path]::GetDirectoryName($norm) }
  while (-not [string]::IsNullOrEmpty($p)) {
    if ($p -match '^[A-Za-z]:$') { $p = "$p\\" }
    $pAcl = Get-AclObject $p $true
    if ($null -eq $pAcl -or -not $pAcl.AreAccessRulesCanonical) {
      return "$field-parent-acl-unreadable"
    }
    $pOwnerObj = $pAcl.GetOwner([System.Security.Principal.SecurityIdentifier])
    if ($null -eq $pOwnerObj) { return "$field-parent-owner-untrusted" }
    $pOwner = $pOwnerObj.Value
    if ($pOwner -notin $osTrustedSids) { return "$field-parent-owner-untrusted" }
    $isOsOwned = $pOwner -in @('${WIN_SYSTEM_SID}', '${WIN_ADMIN_SID}', '${WIN_TRUSTED_INSTALLER_SID}')
    $pRules = $pAcl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
    if ($null -eq $pRules) { return "$field-parent-acl-unreadable" }
    foreach ($rule in $pRules) {
      if (([int]$rule.PropagationFlags -band [int]$inheritOnlyFlag) -ne 0) { continue }
      if ($rule.AccessControlType -ne $allowType) { continue }
      $sid = $rule.IdentityReference.Value
      if ($sid -notin $osTrustedSids) {
        $u = Expand-WinRights $rule.FileSystemRights
        $badMask = [int64]0x000D0040
        if (-not $isOsOwned) { $badMask = $badMask -bor [int64]0x00000006 }
        if (($u -band $badMask) -ne 0) {
          return "$field-parent-acl-too-open"
        }
      }
    }
    $next = [System.IO.Path]::GetDirectoryName((Normalize-WinParentInput $p))
    if ($next -eq $p) { break }
    $p = $next
  }
  return $null
}

function Test-ProtectedItem($spec) {
  $target = [string]$spec.target
  $field = [string]$spec.field
  $kind = [string]$spec.kind
  $access = [string]$spec.access
  $mustExist = [bool]$spec.mustExist
  $requireProtectedRoot = [bool]$spec.requireProtectedRoot
  $aclOnlyAncestors = [bool]$spec.aclOnlyAncestors

  $root = [System.IO.Path]::GetPathRoot($target)
  if ([string]::IsNullOrEmpty($root)) {
    return @{ ok = $false; code = "$field-must-be-absolute" }
  }
  try {
    $di = [System.IO.DriveInfo]::new($root)
    if (-not $di.IsReady) { return @{ ok = $false; code = "$field-volume-unavailable" } }
    if ($di.DriveType -ne [System.IO.DriveType]::Fixed) { return @{ ok = $false; code = "$field-network-or-nonfixed-drive" } }
    if ($di.DriveFormat -ine 'NTFS') { return @{ ok = $false; code = "$field-non-ntfs-volume" } }
  } catch {
    return @{ ok = $false; code = "$field-volume-unavailable" }
  }

  $trimmed = $target.TrimEnd('\\', '/')
  if ($trimmed.Length -le $root.TrimEnd('\\', '/').Length) {
    $rest = ''
  } else {
    $rest = $trimmed.Substring($root.Length)
  }
  $segments = @()
  if (-not [string]::IsNullOrEmpty($rest)) {
    $segments = $rest -split '[\\\\/]+'
  }
  $cur = $root
  $nearest = $null
  $walked = @($root)
  foreach ($seg in $segments) {
    if ([string]::IsNullOrEmpty($seg)) { continue }
    $cur = Join-Path $cur $seg
    $walked += $cur
  }
  foreach ($node in $walked) {
    $isDir = [System.IO.Directory]::Exists($node)
    $isFile = [System.IO.File]::Exists($node)
    if (-not ($isDir -or $isFile)) { break }
    try {
      $attrs = [int][System.IO.File]::GetAttributes($node)
      if (($attrs -band 0x400) -ne 0) {
        return @{ ok = $false; code = "$field-reparse-point-refused" }
      }
    } catch {
      return @{ ok = $false; code = "$field-unreadable" }
    }
    $nearest = $node
  }

  $targetIsDir = [System.IO.Directory]::Exists($target)
  $targetIsFile = [System.IO.File]::Exists($target)
  $exists = $targetIsDir -or $targetIsFile
  if ($mustExist -and -not $exists) {
    return @{ ok = $false; code = "$field-unreadable" }
  }
  if ($exists) {
    if ($kind -eq 'dir' -and -not $targetIsDir) { return @{ ok = $false; code = "$field-not-directory" } }
    if ($kind -eq 'file' -and -not $targetIsFile) { return @{ ok = $false; code = "$field-not-file" } }
  }

  if ($aclOnlyAncestors) {
    if ($null -eq $nearest -or -not [System.IO.Directory]::Exists($nearest)) {
      return @{ ok = $false; code = "$field-not-directory" }
    }
    $parentErr = Test-ParentChain $nearest $field $true
    if ($null -ne $parentErr) { return @{ ok = $false; code = $parentErr } }
    return @{ ok = $true; runtimeSid = $runtimeSid; exists = $exists; nearest = $nearest }
  }

  if ($null -eq $nearest) { return @{ ok = $false; code = "$field-unreadable" } }
  $checkPath = $nearest
  $checkIsDir = [System.IO.Directory]::Exists($checkPath)
  $boundary = $null
  $iterPath = $checkPath
  $iterIsDir = $checkIsDir
  $first = $true

  while (-not [string]::IsNullOrEmpty($iterPath)) {
    $acl = Get-AclObject $iterPath $iterIsDir
    if ($null -eq $acl -or -not $acl.AreAccessRulesCanonical) {
      return @{ ok = $false; code = "$field-acl-unreadable" }
    }
    $ownerObj = $acl.GetOwner([System.Security.Principal.SecurityIdentifier])
    if ($null -eq $ownerObj) { return @{ ok = $false; code = "$field-owner-untrusted" } }
    $owner = $ownerObj.Value
    if ($owner -notin $trustedSids) {
      return @{ ok = $false; code = "$field-owner-untrusted" }
    }
    $rules = $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
    if ($null -eq $rules -or $rules.Count -eq 0) {
      return @{ ok = $false; code = "$field-acl-unreadable" }
    }
    $runtimeMask = [int64]0
    foreach ($rule in $rules) {
      if ($rule.AccessControlType -ne $allowType) {
        return @{ ok = $false; code = "$field-acl-unsupported" }
      }
      $sid = $rule.IdentityReference.Value
      if ($sid -notin $trustedSids) {
        return @{ ok = $false; code = "$field-acl-too-open" }
      }
      if ($sid -eq $runtimeSid -and (([int]$rule.PropagationFlags -band [int]$inheritOnlyFlag) -eq 0)) {
        $runtimeMask = $runtimeMask -bor (Expand-WinRights $rule.FileSystemRights)
      }
    }
    if ($first) {
      $reqMask = [int64]0x00020081
      if ($access -eq 'write') {
        if ($iterIsDir) { $reqMask = [int64]0x000200C7 }
        else { $reqMask = [int64]0x00030083 }
      }
      if (($runtimeMask -band $reqMask) -ne $reqMask) {
        return @{ ok = $false; code = "$field-acl-runtime-access-missing" }
      }
    }
    if ($acl.AreAccessRulesProtected) {
      if ($requireProtectedRoot -and -not $first) {
        return @{ ok = $false; code = "$field-acl-inheritance-not-blocked" }
      }
      $boundary = $iterPath
      break
    }
    if ($requireProtectedRoot -and $first) {
      return @{ ok = $false; code = "$field-acl-inheritance-not-blocked" }
    }
    $parent = [System.IO.Path]::GetDirectoryName($iterPath.TrimEnd('\\', '/'))
    if ([string]::IsNullOrEmpty($parent) -or $parent -eq $iterPath) {
      return @{ ok = $false; code = "$field-acl-inheritance-not-blocked" }
    }
    $iterPath = $parent
    $iterIsDir = $true
    $first = $false
  }

  $parentErr = Test-ParentChain $boundary $field
  if ($null -ne $parentErr) {
    return @{ ok = $false; code = $parentErr }
  }
  return @{ ok = $true; runtimeSid = $runtimeSid; exists = $exists; boundary = $boundary }
}
`;

export function inspectWindowsPaths(specs) {
  if (!isWindows() || !specs.length) return [];
  const normalizedSpecs = specs.map((spec) => ({
    target: assertSafeRawPath(spec.target, spec.field, { allowSyncedName: spec.allowSyncedName === true }),
    field: spec.field,
    kind: spec.kind ?? 'any',
    access: spec.access ?? 'read',
    mustExist: spec.mustExist !== false,
    requireProtectedRoot: spec.requireProtectedRoot === true,
    aclOnlyAncestors: spec.aclOnlyAncestors === true,
  }));
  const results = runPowerShellJson(`
${PS_INSPECT_HELPERS}
$out = @()
foreach ($spec in $payload) {
  $out += (Test-ProtectedItem $spec)
}
ConvertTo-Json -InputObject $out -Compress
`, normalizedSpecs);
  return Array.isArray(results) ? results : [results];
}

/**
 * Verify all listed paths on Windows (fixed local NTFS, zero reparse points, trusted owner,
 * blocked-inheritance boundary, allowlisted numeric SIDs, safe parent chain). Throws on first failure.
 */
export function assertWindowsProtectedPaths(specs) {
  const checked = specs.map((spec) => ({
    ...spec,
    normalized: assertSafeRawPath(spec.target, spec.field, { allowSyncedName: spec.allowSyncedName === true }),
  }));
  if (!isWindows()) return checked.map((entry) => entry.normalized);
  const results = inspectWindowsPaths(checked);
  for (let i = 0; i < results.length; i += 1) {
    const res = results[i];
    if (!res || res.ok !== true) {
      throw new Error(res?.code || `${checked[i].field}-acl-unreadable`);
    }
  }
  return checked.map((entry) => entry.normalized);
}

const PS_ENSURE_PROTECTED_DIR = `
${PS_INSPECT_HELPERS}
$target = [string]$payload.target
$field = [string]$payload.field
if ([System.IO.File]::Exists($target)) {
  ConvertTo-Json -InputObject @{ ok = $false; code = "$field-not-directory" } -Compress
  exit 0
}
if ([System.IO.Directory]::Exists($target)) {
  $res = Test-ProtectedItem @{
    target = $target
    field = $field
    kind = 'dir'
    access = 'write'
    mustExist = $true
    requireProtectedRoot = $false
    aclOnlyAncestors = $false
  }
  ConvertTo-Json -InputObject $res -Compress
  exit 0
}
$pre = Test-ProtectedItem @{
  target = $target
  field = $field
  kind = 'dir'
  access = 'write'
  mustExist = $false
  requireProtectedRoot = $false
  aclOnlyAncestors = $true
}
if (-not $pre.ok) {
  ConvertTo-Json -InputObject $pre -Compress
  exit 0
}
$sysSid = [System.Security.Principal.SecurityIdentifier]::new('${WIN_SYSTEM_SID}')
$admSid = [System.Security.Principal.SecurityIdentifier]::new('${WIN_ADMIN_SID}')
$ds = [System.Security.AccessControl.DirectorySecurity]::new()
$ds.SetAccessRuleProtection($true, $false)
$inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
$prop = [System.Security.AccessControl.PropagationFlags]::None
$full = [System.Security.AccessControl.FileSystemRights]::FullControl
$ds.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($runtimeIdentity.User, $full, $inherit, $prop, 'Allow'))
$ds.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($sysSid, $full, $inherit, $prop, 'Allow'))
$ds.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($admSid, $full, $inherit, $prop, 'Allow'))

$root = [System.IO.Path]::GetPathRoot($target)
$rel = $target.Substring($root.Length)
$parts = $rel -split '[\\\\/]+'
$cur = $root
foreach ($part in $parts) {
  if ([string]::IsNullOrEmpty($part)) { continue }
  $cur = Join-Path $cur $part
  if (-not [System.IO.Directory]::Exists($cur)) {
    [System.IO.Directory]::CreateDirectory($cur, $ds) | Out-Null
  }
}
$post = Test-ProtectedItem @{
  target = $target
  field = $field
  kind = 'dir'
  access = 'write'
  mustExist = $true
  requireProtectedRoot = $false
  aclOnlyAncestors = $false
}
ConvertTo-Json -InputObject $post -Compress
`;

/**
 * Ensure a private directory exists safely:
 * - If it already exists, never mutates its ACL; verifies it strictly and fails closed if permissive.
 * - If it does not exist, verifies fixed NTFS, zero reparse points, and safe ancestors, then creates
 *   it atomically with protected inheritance and allowlisted numeric-SID DACL (0700 on POSIX).
 */
export function ensureProtectedDirectory(directory, field = 'dir', { allowSyncedName = false } = {}) {
  const normalized = assertSafeRawPath(directory, field, { allowSyncedName });
  if (!isWindows()) {
    if (fs.existsSync(normalized)) {
      const stat = fs.lstatSync(normalized);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`${field}-not-directory`);
    } else {
      fs.mkdirSync(normalized, { recursive: true, mode: 0o700 });
    }
    return fs.realpathSync(normalized);
  }
  const result = runPowerShellJson(PS_ENSURE_PROTECTED_DIR, { target: normalized, field });
  if (!result || result.ok !== true) {
    throw new Error(result?.code || `${field}-acl-unreadable`);
  }
  return fs.realpathSync(normalized);
}

/**
 * Verify an existing private file before reading or replacing it.
 */
export function assertPrivateFileAccess(file, { field = 'file', access = 'read', allowSyncedName = false } = {}) {
  const normalized = assertSafeRawPath(file, field, { allowSyncedName });
  if (!isWindows()) {
    let stat;
    try {
      stat = fs.lstatSync(normalized);
    } catch {
      throw new Error(`${field}-unreadable`);
    }
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`${field}-invalid`);
    if ((stat.mode & 0o077) !== 0) throw new Error(`${field}-permissions-too-open`);
    return normalized;
  }
  assertWindowsProtectedPaths([{
    target: normalized, field, kind: 'file', access, mustExist: true, allowSyncedName,
  }]);
  return normalized;
}

/**
 * Create/replace a secret file atomically with private permissions from its first write.
 */
export function writePrivateFileAtomic(file, content, { field = 'file', allowSyncedName = false } = {}) {
  const normalized = assertSafeRawPath(file, field, { allowSyncedName });
  if (fs.existsSync(normalized)) {
    assertPrivateFileAccess(normalized, { field, access: 'write', allowSyncedName });
  }
  const dir = ensureProtectedDirectory(path.dirname(normalized), `${field}-dir`, { allowSyncedName });
  const target = path.join(dir, path.basename(normalized));
  const temporary = path.join(dir, `.tmp-${process.pid}-${randomBytes(6).toString('hex')}`);
  try {
    fs.writeFileSync(temporary, content, { flag: 'wx', mode: 0o600 });
    if (!isWindows()) {
      fs.chmodSync(temporary, 0o600);
    } else {
      assertWindowsProtectedPaths([{
        target: temporary, field, kind: 'file', access: 'write', mustExist: true, allowSyncedName,
      }]);
    }
    fs.renameSync(temporary, target);
    if (!isWindows()) {
      fs.chmodSync(target, 0o600);
    }
    assertPrivateFileAccess(target, { field, access: 'write', allowSyncedName });
  } catch (error) {
    try { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); } catch { /* best effort */ }
    throw error;
  }
  return target;
}

/**
 * Test-only helper to create/harden a synthetic test workspace directory with blocked inheritance
 * and allowlisted numeric SIDs on Windows (equivalent to `chmod 0700` on POSIX).
 */
export function protectTestDirectory(directory) {
  const normalized = assertSafeRawPath(directory, 'test-dir');
  if (!isWindows()) {
    fs.mkdirSync(normalized, { recursive: true, mode: 0o700 });
    fs.chmodSync(normalized, 0o700);
    return fs.realpathSync(normalized);
  }
  runPowerShellJson(`
$target = [string]$payload.target
if (-not [System.IO.Directory]::Exists($target)) {
  [System.IO.Directory]::CreateDirectory($target) | Out-Null
}
$runtimeSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$sysSid = [System.Security.Principal.SecurityIdentifier]::new('${WIN_SYSTEM_SID}')
$admSid = [System.Security.Principal.SecurityIdentifier]::new('${WIN_ADMIN_SID}')
$ds = [System.Security.AccessControl.DirectorySecurity]::new()
$ds.SetAccessRuleProtection($true, $false)
$inherit = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
$prop = [System.Security.AccessControl.PropagationFlags]::None
$full = [System.Security.AccessControl.FileSystemRights]::FullControl
$ds.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($runtimeSid, $full, $inherit, $prop, 'Allow'))
$ds.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($sysSid, $full, $inherit, $prop, 'Allow'))
$ds.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($admSid, $full, $inherit, $prop, 'Allow'))
[System.IO.DirectoryInfo]::new($target).SetAccessControl($ds)
ConvertTo-Json -InputObject @{ ok = $true } -Compress
`, { target: normalized });
  return fs.realpathSync(normalized);
}
