-- Existing installations: serve company images through the authenticated API.
update storage.buckets set public = false where id = 'profile-photos';
