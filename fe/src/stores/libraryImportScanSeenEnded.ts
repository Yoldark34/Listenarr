/*
 * Listenarr - Audiobook Management System
 * Copyright (C) 2024-2026 Listenarr Contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published
 * by the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */
import { SCAN_HISTORY_SHOWN } from '@/utils/libraryImportScanTask'
import type { ScanJob } from '@/stores/libraryImportScanJobs'

// The scans this tab saw end, kept in the tab's session storage: after a reload they are still in its
// history, though the server may no longer hold them
export const SEEN_ENDED_STORAGE_KEY = 'listenarr.libraryImport.seenEndedScans'

export function readSeenEndedScans(storage: Storage): ScanJob[] {
  try {
    const saved = JSON.parse(storage.getItem(SEEN_ENDED_STORAGE_KEY) ?? '[]')
    return Array.isArray(saved) ? (saved as ScanJob[]) : []
  } catch {
    return []
  }
}

// Newest started first, the ten the history shows
export function rememberSeenEndedScan(storage: Storage, job: ScanJob) {
  const kept = [
    job,
    ...readSeenEndedScans(storage).filter((seen) => seen.jobExternalId !== job.jobExternalId),
  ]
    .sort((left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt))
    .slice(0, SCAN_HISTORY_SHOWN)
  try {
    storage.setItem(SEEN_ENDED_STORAGE_KEY, JSON.stringify(kept))
  } catch {
    /* non-fatal: the history just does not survive a reload */
  }
}
