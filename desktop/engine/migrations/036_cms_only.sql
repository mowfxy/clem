-- A saved CMS file whose copy was cleared to free room (docs/GUC-VPS-ENGINE.md "Cleaning up the VPS"): 'cms' means
-- the bytes are on the CMS only and are read from there when needed. The row stays, so checks don't download it again.
alter table file_objects drop constraint if exists file_objects_location_check;
alter table file_objects add constraint file_objects_location_check check (location in ('device', 'vps', 'drive', 'cms'));
