// Which version of each data file belongs to this version of the app: { 'data/…json': hash }.
// Empty in the repository (files are then used as they are); build/data_versions.py fills it in
// when the site is deployed. Loaded by the page and by the service worker.
self.ORBIS_DATA = {};
