import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { LocalD1Database } from "./local-database";

export type StorageMaintenanceSummary = {
  removedOrphanPartitions: number;
  trimmedCachePartitions: number;
  reclaimedBytes: number;
};

export type SyncLogPruneSummary = {
  prunedRows: number;
  remainingRows: number;
  vacuumed: boolean;
};

const DEFAULT_MAX_PARTITION_CACHE_BYTES = 16 * 1024 * 1024; // 16 MB disposable cache cap per partition
const DISPOSABLE_CACHE_DIRS = ["Code Cache", "Cache", "GPUCache", "DawnWebGPUCache", "DawnGraphiteCache"];

/**
 * Normalize an Electron partition string (`persist:foo` or `foo`) into its
 * single-segment directory name under `<dataDirectory>/Partitions/`.
 */
export function partitionDirectoryName(profilePartition: string): string | null {
  const cleaned = profilePartition.replace(/^persist:/, "").trim();
  if (!cleaned || cleaned.includes("/") || cleaned.includes("\\") || cleaned === "." || cleaned === "..") return null;
  return cleaned;
}

/**
 * Safely removes only:
 * 1) Orphaned `submission-manager-*` partition directories that no longer belong
 *    to any row in `platform_accounts`.
 * 2) Purely disposable Chromium cache directories (`Code Cache`, `Cache`, etc.)
 *    inside active partitions when their combined cache exceeds `maxCacheBytes`.
 *
 * Authentication state (`Cookies`, `Local Storage`, `Session Storage`,
 * `IndexedDB`, `WebStorage`, `Service Worker`, `Trust Tokens`, `DIPS`,
 * `TransportSecurity`) is NEVER touched on active partitions.
 * Must run before `session.fromPartition()` opens those partitions.
 */
export async function maintainPartitionStorage(
  dataDirectory: string,
  activeProfilePartitions: Iterable<string>,
  options?: { maxCacheBytes?: number },
): Promise<StorageMaintenanceSummary> {
  const maxCacheBytes = options?.maxCacheBytes ?? DEFAULT_MAX_PARTITION_CACHE_BYTES;
  const partitionsRoot = path.join(dataDirectory, "Partitions");
  const activeNames = new Set<string>();
  for (const partition of activeProfilePartitions) {
    const name = partitionDirectoryName(partition);
    if (name) activeNames.add(name);
  }

  let entries: Array<{ name: string; isDirectory: () => boolean }>;
  try {
    entries = await readdir(partitionsRoot, { withFileTypes: true });
  } catch {
    return { removedOrphanPartitions: 0, trimmedCachePartitions: 0, reclaimedBytes: 0 };
  }

  let removedOrphanPartitions = 0;
  let trimmedCachePartitions = 0;
  let reclaimedBytes = 0;

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const entryPath = path.join(partitionsRoot, entry.name);
    if (!activeNames.has(entry.name)) {
      if (!entry.name.startsWith("submission-manager-")) continue;
      const bytes = await directorySizeBytes(entryPath);
      await rm(entryPath, { recursive: true, force: true }).catch(() => undefined);
      removedOrphanPartitions += 1;
      reclaimedBytes += bytes;
      continue;
    }

    let cacheBytes = 0;
    const presentCaches: Array<{ target: string; bytes: number }> = [];
    for (const cacheName of DISPOSABLE_CACHE_DIRS) {
      const target = path.join(entryPath, cacheName);
      const bytes = await directorySizeBytes(target);
      if (bytes > 0) {
        cacheBytes += bytes;
        presentCaches.push({ target, bytes });
      }
    }
    if (cacheBytes > maxCacheBytes) {
      for (const item of presentCaches) {
        await rm(item.target, { recursive: true, force: true }).catch(() => undefined);
        reclaimedBytes += item.bytes;
      }
      trimmedCachePartitions += 1;
    }
  }

  return { removedOrphanPartitions, trimmedCachePartitions, reclaimedBytes };
}

/** Remove a disconnected account's partition folder from disk. */
export async function removePartitionDirectory(dataDirectory: string, profilePartition: string): Promise<void> {
  const name = partitionDirectoryName(profilePartition);
  if (!name || !name.startsWith("submission-manager-")) return;
  const target = path.join(dataDirectory, "Partitions", name);
  await rm(target, { recursive: true, force: true }).catch(() => undefined);
}

/**
 * Keep the database lean without touching any submission, manuscript, journal,
 * or status event record. Retains the latest `keepPerAccount` sync logs for
 * every active account and removes stale logs from disconnected accounts.
 */
export function pruneSyncLogs(
  database: LocalD1Database,
  ownerId: string,
  options?: { keepPerAccount?: number; keepOrphanLogs?: number; vacuumThreshold?: number },
): SyncLogPruneSummary {
  const keepPerAccount = Math.max(5, options?.keepPerAccount ?? 40);
  const keepOrphanLogs = Math.max(0, options?.keepOrphanLogs ?? 20);
  const vacuumThreshold = options?.vacuumThreshold ?? 200;

  let prunedRows = 0;
  database.raw.transaction(() => {
    const accounts = database.raw.prepare("SELECT id FROM platform_accounts WHERE owner_user_id = ?")
      .all(ownerId) as Array<{ id: string }>;
    const deleteAccountLogs = database.raw.prepare(`DELETE FROM sync_logs
      WHERE owner_user_id = ? AND platform_account_id = ? AND id NOT IN (
        SELECT id FROM sync_logs
        WHERE owner_user_id = ? AND platform_account_id = ?
        ORDER BY started_at DESC, id DESC LIMIT ?
      )`);
    for (const account of accounts) {
      prunedRows += Number(deleteAccountLogs.run(ownerId, account.id, ownerId, account.id, keepPerAccount).changes);
    }
    // Prune logs whose account was already disconnected (platform_account_id IS NULL or missing).
    const deleteOrphanLogs = database.raw.prepare(`DELETE FROM sync_logs
      WHERE owner_user_id = ? AND (
        platform_account_id IS NULL
        OR platform_account_id NOT IN (SELECT id FROM platform_accounts WHERE owner_user_id = ?)
      ) AND id NOT IN (
        SELECT id FROM sync_logs
        WHERE owner_user_id = ? AND (
          platform_account_id IS NULL
          OR platform_account_id NOT IN (SELECT id FROM platform_accounts WHERE owner_user_id = ?)
        )
        ORDER BY started_at DESC, id DESC LIMIT ?
      )`);
    prunedRows += Number(deleteOrphanLogs.run(ownerId, ownerId, ownerId, ownerId, keepOrphanLogs).changes);
  })();

  let vacuumed = false;
  if (prunedRows >= vacuumThreshold) {
    try {
      database.raw.exec("VACUUM");
      database.raw.pragma("wal_checkpoint(TRUNCATE)");
      vacuumed = true;
    } catch {
      // Skip vacuum if another handle temporarily holds a lock.
    }
  }

  const remaining = database.raw.prepare("SELECT COUNT(*) AS total FROM sync_logs WHERE owner_user_id = ?")
    .get(ownerId) as { total: number };
  return { prunedRows, remainingRows: Number(remaining.total ?? 0), vacuumed };
}

async function directorySizeBytes(targetPath: string): Promise<number> {
  let info;
  try {
    info = await stat(targetPath);
  } catch {
    return 0;
  }
  if (!info.isDirectory()) return info.size;
  let total = 0;
  let entries;
  try {
    entries = await readdir(targetPath, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const child = path.join(targetPath, entry.name);
    if (entry.isDirectory()) total += await directorySizeBytes(child);
    else if (entry.isFile()) {
      try { total += (await stat(child)).size; } catch { /* ignore transient files */ }
    }
  }
  return total;
}
