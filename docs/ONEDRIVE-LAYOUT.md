# PIXIE — OneDrive folder layout

Inside the app folder only (`Files.ReadWrite.AppFolder`). Every
folder has one job and a readable name, so the user can inspect
their data without the app.

```text
PIXIE/
  pages/       one JSON file per page: pages/<id>.json
  tags/        tag definitions
  media/       images and attachments
  records/     voice recordings; records/fence.json holds the old-build write fence (newest app version that has written)
  devices/     one presence card per device: devices/<deviceId>.json
  trash/       sequence.json plus immutable op-<seq>.json files
  backups/     Friday 09:00 weekly snapshots; retention latest 4 weekly, then monthly 6
  cloud-files/ files the user uploaded by hand; never synced data
```

Rules:

- Page files are the truth. Indexes are derived and rebuildable.
- Writes are conditional on the revision last read. A stale write
  is rejected by the provider, then merged or shown as conflict.
- Presence cards and the operation log live beside the data they
  protect, on the same reference store.
- Snapshots are single files under `backups/`; cleanup of log
  operations rides the snapshot, never runs ahead of it. The weekly
  snapshot runs Friday 09:00 local with catch-up on open/online/
  focus, guarded cleanup runs automatically after it, and explicit
  snapshot creation remains available. Retention never deletes the
  newest snapshot covering an incomplete deletion.
- Presence cards record the last delete/restore operation applied
  and last successful sync. Normal sync never reactivates a
  deactivated card.
