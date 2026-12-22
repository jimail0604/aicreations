/* =========================================================
   BiToBi — Application logic
   ========================================================= */

(() => {
  'use strict';

  document.documentElement.classList.add('js');

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
  const icon = (name, className = 'icon') => `<svg class="${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const escapeHtml = (value = '') => String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');

  const avatarMarkup = (initials, photoUrl, className = 'monogram') => {
    if (!photoUrl) return `<span class="${className}">${escapeHtml(initials || 'ΕΤ')}</span>`;
    return `<span class="${className} has-photo"><img class="monogram__img" src="${escapeHtml(photoUrl)}" alt="" loading="lazy"></span>`;
  };

  const setAvatar = (element, initials, photoUrl) => {
    if (!element) return;
    element.classList.toggle('has-photo', Boolean(photoUrl));
    element.innerHTML = photoUrl
      ? `<img class="monogram__img" src="${escapeHtml(photoUrl)}" alt="">`
      : escapeHtml(initials || 'ΕΤ');
  };

  async function apiRequest(path, options = {}) {
    const config = {
      method: options.method || 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(options.headers || {}) },
    };
    if (options.body !== undefined) {
      config.headers['Content-Type'] = 'application/json; charset=utf-8';
      config.body = JSON.stringify(options.body);
    }

    let response;
    try {
      response = await fetch(path, config);
    } catch (cause) {
      const error = new Error('Δεν είναι δυνατή η σύνδεση με τον server. Ελέγξτε τη σύνδεσή σας και δοκιμάστε ξανά.');
      error.network = true;
      throw error;
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch (cause) {
      payload = null;
    }

    if (!response.ok) {
      const error = new Error(payload?.error || 'Το αίτημα δεν ολοκληρώθηκε. Δοκιμάστε ξανά.');
      error.status = response.status;
      error.field = payload?.field || null;
      error.code = payload?.code || null;
      error.payload = payload || null;
      throw error;
    }
    return payload;
  }

  const DAY = 24 * 60 * 60 * 1000;
  const MONTHS = ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαΐ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ'];
  const now = Date.now();

  const isoInDays = (days) => new Date(now + days * DAY).toISOString();
  const formatDate = (iso, includeYear = true) => {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '—';
    return `${date.getDate()} ${MONTHS[date.getMonth()]}${includeYear ? ` ${date.getFullYear()}` : ''}`;
  };
  const formatAmount = (number) => new Intl.NumberFormat('el-GR').format(Math.round(Number(number) || 0));
  const euro = (number) => `€${formatAmount(number)}`;
  const budgetLabel = (min, max) => {
    if (min && max) return `${euro(min)} – ${euro(max)}`;
    if (max) return `Έως ${euro(max)}`;
    if (min) return `Από ${euro(min)}`;
    return 'Κατόπιν συνεννόησης';
  };
  const weeksLabel = (weeks) => {
    const value = Number(weeks) || 1;
    return `Εντός ${value} ${value === 1 ? 'εβδομάδας' : 'εβδομάδων'}`;
  };
  const delayText = (weeks) => {
    const value = Number(weeks) || 1;
    return `${value} ${value === 1 ? 'εβδομάδα' : 'εβδομάδες'}`;
  };
  const normalize = (value = '') => String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  const relativeTime = (timestamp) => {
    const diff = Math.max(0, Date.now() - Number(timestamp));
    const minutes = Math.floor(diff / 60000);
    if (minutes < 1) return 'μόλις τώρα';
    if (minutes < 60) return `πριν ${minutes}′`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `πριν ${hours} ${hours === 1 ? 'ώρα' : 'ώρες'}`;
    const days = Math.floor(hours / 24);
    if (days === 1) return 'χθες';
    return `πριν ${days} ημέρες`;
  };

  const deadlineLabel = (iso) => {
    if (!iso) return '';
    const days = Math.ceil((new Date(iso).getTime() - Date.now()) / DAY);
    if (days <= 0) return 'Έληξε';
    if (days === 1) return 'Λήξη αύριο';
    return `Λήξη σε ${days} ημέρες`;
  };

  const formatFileSize = (bytes) => {
    if (!bytes) return '0 KB';
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  };

  const truncate = (text, max = 180) => {
    const clean = String(text).replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max).trim()}…` : clean;
  };

  const CATEGORIES = {
    lighting: { label: 'Φωτισμός', icon: 'lamp' },
    metal: { label: 'Μεταλλοκατασκευές', icon: 'beam' },
    wood: { label: 'Ξυλουργικές Εργασίες', icon: 'plank' },
    marble: { label: 'Μάρμαρο & Πέτρα', icon: 'layers' },
    renovation: { label: 'Ανακαινίσεις / Εργολαβίες', icon: 'building' },
  };

  const companies = [];

  const demoCompany = {
    id: 'demo',
    name: 'Επαληθευμένη επιχείρηση',
    monogram: 'ΕΤ',
    field: 'B2B επιχείρηση',
    sector: 'B2B επιχείρηση',
    city: 'Ελλάδα',
    taxId: '',
    eco: false,
    projectsCount: 0,
    since: new Date().getFullYear(),
    response: '—',
    repeatRate: '—',
    description: '',
    tags: [],
    certifications: ['Επαληθευμένο email'],
    samples: [],
  };

  const projectSeeds = [];

  const directoryIds = [];

  const state = {
    category: 'all',
    location: 'all',
    eco: false,
    search: '',
    sort: 'newest',
    projects: [],
    publicCompanyCount: 0,
    saved: new Set(),
    bids: new Map(),
    postFiles: [],
    postPhotos: [],
    dashboard: { myProjects: [], sentOffers: [] },
    profileTab: 'projects',
    highlightId: null,
    profile: null,
    pendingAction: null,
    authReady: false,
    editToken: null,
    editExpiresAt: null,
    pendingPhoto: null,
    verificationEmail: '',
    verificationDevCode: '',
    verificationAction: null,
  };
  let authReadyPromise = null;

  const getCompany = (id) => companies.find((company) => company.id === id)
    || (state.profile && `profile-${state.profile.id}` === id ? {
      ...demoCompany,
      id,
      name: state.profile.companyName || demoCompany.name,
      monogram: state.profile.initials || demoCompany.monogram,
      field: state.profile.sector || demoCompany.field,
      sector: state.profile.sector || demoCompany.sector,
      city: state.profile.city || demoCompany.city,
      taxId: state.profile.vatDisplay || '',
      photoUrl: state.profile.photoUrl || '',
      description: state.profile.description || '',
    } : demoCompany);
  const categories = Object.entries(CATEGORIES);
  const projectsGrid = $('#projects-grid');
  const filterTabs = $('#filter-tabs');
  const projectSearch = $('#project-search');
  const locationFilter = $('#location-filter');
  const ecoFilter = $('#eco-filter');
  const clearFilters = $('#clear-filters');
  const sortProjects = $('#sort-projects');
  const feedCount = $('#feed-count');
  const feedCountLabel = $('#feed-count-label');
  const companiesGrid = $('#companies-grid');
  const projectDialog = $('#project-dialog');
  const projectDialogContent = $('#project-dialog-content');
  const companyDialog = $('#company-dialog');
  const companyDialogContent = $('#company-dialog-content');
  const postDialog = $('#post-dialog');
  const loginDialog = $('#login-dialog');
  const registerDialog = $('#register-dialog');
  const profileDialog = $('#profile-dialog');
  const legalDialog = $('#legal-dialog');
  const toastStack = $('#toast-stack');
  const mobileNav = $('#mobile-nav');
  const mobileToggle = $('[data-mobile-toggle]');
  const headerLogin = $('#header-login');
  const headerAccount = $('#header-account');
  const mobileLogin = $('#mobile-login');
  const mobileAccount = $('#mobile-account');
  const footerLogin = $('#footer-login');
  const footerAccount = $('#footer-account');
  const heroStatProjects = $('#hero-stat-projects');
  const heroStatCompanies = $('#hero-stat-companies');
  const heroStatOffers = $('#hero-stat-offers');
  const directoryCountValue = $('#directory-count-value');

  function updateNetworkStats() {
    const projects = Array.isArray(state.projects) ? state.projects : [];
    const companyIds = new Set(
      companies
        .filter((company) => String(company.id).startsWith('profile-'))
        .map((company) => company.id)
    );
    projects.forEach((project) => {
      if (project && typeof project.companyId === 'string' && project.companyId.startsWith('profile-')) {
        companyIds.add(project.companyId);
      }
    });
    if (state.profile?.id) companyIds.add(`profile-${state.profile.id}`);
    const companiesCount = isGuest() ? state.publicCompanyCount : companyIds.size;
    const offersCount = projects.reduce((sum, project) => sum + (Number(project.offers) || 0), 0);
    if (heroStatProjects) heroStatProjects.textContent = String(projects.length);
    if (heroStatCompanies) heroStatCompanies.textContent = String(companiesCount);
    if (heroStatOffers) heroStatOffers.textContent = String(offersCount);
    if (directoryCountValue) directoryCountValue.textContent = String(companiesCount);
  }

  /* ---------- Rendering: project feed ---------- */

  function getFilteredProjects() {
    const search = normalize(state.search.trim());
    let list = state.projects.filter((project) => {
      if (state.category !== 'all' && project.category !== state.category) return false;
      if (state.location !== 'all' && project.location !== state.location) return false;
      if (state.eco && !project.eco) return false;
      if (search) {
        const company = isGuest() ? null : getCompany(project.companyId);
        const haystack = normalize([
          project.title,
          project.details || project.summary,
          project.materials,
          company ? company.name : '',
          CATEGORIES[project.category]?.label || '',
        ].join(' '));
        if (!haystack.includes(search)) return false;
      }
      return true;
    });

    list = list.slice().sort((a, b) => {
      if (state.sort === 'budget') return (b.budgetMax || 0) - (a.budgetMax || 0);
      if (state.sort === 'offers') return a.offers - b.offers;
      return b.postedAt - a.postedAt;
    });
    return list;
  }

  function renderFilterTabs() {
    const counts = { all: state.projects.length };
    state.projects.forEach((project) => {
      counts[project.category] = (counts[project.category] || 0) + 1;
    });
    filterTabs.innerHTML = [
      `<button class="filter-tab${state.category === 'all' ? ' is-active' : ''}" type="button" data-category="all" aria-pressed="${state.category === 'all'}">Όλα <span class="filter-tab__count">${counts.all || 0}</span></button>`,
      ...categories.map(([key, category]) => `
        <button class="filter-tab${state.category === key ? ' is-active' : ''}" type="button" data-category="${key}" aria-pressed="${state.category === key}">
          ${category.label} <span class="filter-tab__count">${counts[key] || 0}</span>
        </button>`),
    ].join('');
  }

  function projectFilesMarkup(project) {
    if (isGuest() && project.attachmentCount) {
      return `<div class="pc-files"><button class="pc-file" type="button" data-open-project="${project.id}">${icon('lock')}Συνημμένα: ${project.attachmentCount}</button></div>`;
    }
    if (!project.attachments?.length) return '';
    const files = project.attachments.slice(0, 2).map((file) => `
      <button class="pc-file" type="button" data-open-project="${project.id}">
        ${icon('file')}<span>${escapeHtml(file.name)}</span>
      </button>`).join('');
    const extra = project.attachments.length > 2
      ? `<span class="pc-file">+${project.attachments.length - 2}</span>` : '';
    return `<div class="pc-files"><span class="pc-files__label">${icon('paperclip')}Συνημμένα:</span>${files}${extra}</div>`;
  }

  function projectPhotoMarkup(project) {
    const photo = project.photos?.[0];
    if (!photo?.url) return '';
    const count = project.photos.length;
    return `
      <button class="pc-media" type="button" data-open-project="${project.id}" aria-label="Προβολή φωτογραφιών αγγελίας">
        <img src="${escapeHtml(photo.url)}" alt="" loading="lazy">
        <span class="pc-media__badge">${icon('image')}${count > 1 ? `${count} φωτογραφίες` : 'Φωτογραφία'}</span>
      </button>`;
  }

  function isGuest() {
    return !state.profile;
  }

  function projectCardMarkup(project, index) {
    const company = isGuest() ? null : getCompany(project.companyId);
    const category = CATEGORIES[project.category] || CATEGORIES.lighting;
    const saved = state.saved.has(project.id);
    const hasBid = state.bids.has(project.id);
    const bidWord = project.offers === 1 ? 'Προσφορά' : 'Προσφορές';
    const posterMarkup = isGuest() ? `
        <button class="pc-poster pc-poster--locked" type="button" data-open-login-inline data-login-reason="company" aria-label="Συνδεθείτε για να δείτε τα στοιχεία της επιχείρησης">
          <span class="monogram monogram--sm pc-poster__lock">${icon('lock', 'icon icon--sm')}</span>
          <span class="pc-poster__body">
            <span class="pc-poster__name">Επαληθευμένη επιχείρηση${icon('shield-check')}</span>
            <span class="pc-poster__meta pc-poster__meta--locked">Συνδεθείτε για να δείτε τα στοιχεία</span>
          </span>
        </button>` : `
        <div class="pc-poster">
          ${avatarMarkup(company.monogram, company.photoUrl, 'monogram monogram--sm')}
          <span class="pc-poster__body">
            <span class="pc-poster__name">${escapeHtml(company.name)}${icon('shield-check')}</span>
            <span class="pc-poster__meta">Email επαληθευμένο<span class="dot"></span>${escapeHtml(company.city || 'Ελλάδα')}</span>
          </span>
        </div>`;
    return `
      <article class="project-card${project.isNew ? ' is-new' : ''}" data-card-id="${project.id}" style="animation-delay:${Math.min(index * 45, 220)}ms">
        <div class="pc-top">
          <span class="tag-cat">${icon(category.icon)}${category.label}</span>
          <div class="pc-top__right">

            ${project.isNew ? '<span class="pc-new">ΝΕΟ</span>' : ''}
            <span class="pc-time">${relativeTime(project.postedAt)}</span>
            <button class="pc-save${saved ? ' is-saved' : ''}" type="button" data-save-project="${project.id}" aria-pressed="${saved}" aria-label="${saved ? 'Αφαίρεση από αποθηκευμένα' : 'Αποθήκευση έργου'}">
              ${icon('bookmark')}
            </button>
          </div>
        </div>
        ${projectPhotoMarkup(project)}
        ${posterMarkup}
        <h3 class="pc-title">
          <button class="pc-title__button" type="button" data-open-project="${project.id}">${escapeHtml(project.title)}</button>
        </h3>
        <p class="pc-desc">${escapeHtml(project.summary)}</p>
        <span class="pc-materials">${icon('layers')}<span class="pc-materials__text"><strong>Υλικά:</strong> ${escapeHtml(project.materials)}</span></span>
        ${projectFilesMarkup(project)}
        <div class="pc-specs">
          <div class="pc-spec">
            <span class="pc-spec__label">Ενδεικτικό budget</span>
            <span class="pc-spec__value">${budgetLabel(project.budgetMin, project.budgetMax)}</span>
          </div>
          <div class="pc-spec">
            <span class="pc-spec__label">Επιθυμητή παράδοση</span>
            <span class="pc-spec__value">${weeksLabel(project.deliveryWeeks)}</span>
          </div>
          ${project.eco ? `<span class="tag-eco">${icon('leaf')}Eco-Verified</span>` : ''}
        </div>
        <div class="pc-foot">
          <span class="pc-bids">
            ${icon('users')}<strong>${project.offers}</strong> ${bidWord}
            ${hasBid ? `<span class="pc-bids__mine" aria-label="Έχετε υποβάλει προσφορά">${icon('check-circle')}</span>` : ''}
          </span>
          <button class="pc-cta" type="button" data-open-project="${project.id}">
            ${hasBid ? 'Προβολή &amp; ενημέρωση προσφοράς' : 'Προβολή Λεπτομερειών &amp; Υποβολή Προσφοράς'}
            ${icon('arrow-right')}
          </button>
        </div>
      </article>`;
  }

  function ctaTileMarkup() {
    return `
      <aside class="cta-tile">
        <span class="cta-tile__icon">${icon('plus')}</span>
        <h3>Έχετε ένα έργο προς ανάθεση;</h3>
        <p>Δημοσιεύστε το δωρεάν και λάβετε στοχευμένες προσφορές από επαληθευμένες ελληνικές επιχειρήσεις.</p>
        <button class="cta-tile__link" type="button" data-open-post>Δημοσίευση νέου έργου${icon('arrow-right', 'icon icon--xs')}</button>
      </aside>`;
  }

  function emptyStateMarkup() {
    const hasFilters = state.category !== 'all' || state.location !== 'all' || state.eco || state.search.trim();
    if (hasFilters) {
      return `
      <div class="empty-state">
        <span class="empty-state__icon">${icon('search')}</span>
        <h3>Δεν βρέθηκαν έργα με αυτά τα φίλτρα.</h3>
        <p>Δοκιμάστε διαφορετική κατηγορία ή περιοχή, ή καθαρίστε τα φίλτρα για να δείτε όλες τις διαθέσιμες αγγελίες.</p>
        <div class="empty-state__actions">
          <button class="btn btn--ghost btn--sm" type="button" data-clear-filters>Καθαρισμός φίλτρων</button>
          <button class="btn btn--primary btn--sm" type="button" data-open-post>${icon('plus')}Δημοσίευση έργου</button>
        </div>
      </div>`;
    }
    return `
      <div class="empty-state">
        <span class="empty-state__icon">${icon('briefcase')}</span>
        <h3>Δεν υπάρχουν ακόμη δημοσιευμένα έργα.</h3>
        <p>Το δίκτυο είναι έτοιμο. Δημοσιεύστε το πρώτο έργο και λάβετε προσφορές από επαληθευμένες ελληνικές επιχειρήσεις.</p>
        <div class="empty-state__actions">
          <button class="btn btn--primary btn--sm" type="button" data-open-post>${icon('plus')}Δημοσίευση έργου</button>
        </div>
      </div>`;
  }

  function renderProjects() {
    const filtered = getFilteredProjects();
    const total = state.projects.length;

    feedCount.textContent = filtered.length === total ? String(total) : `${filtered.length}`;
    if (filtered.length === total) {
      feedCountLabel.textContent = total === 1 ? 'ανοιχτό έργο' : 'ανοιχτά έργα';
    } else {
      feedCountLabel.textContent = `από ${total} έργα`;
    }

    updateNetworkStats();

    if (!filtered.length) {
      projectsGrid.innerHTML = emptyStateMarkup();
      return;
    }

    projectsGrid.innerHTML = filtered.map((project, index) => projectCardMarkup(project, index)).join('') + ctaTileMarkup();

    if (state.highlightId) {
      const id = state.highlightId;
      state.highlightId = null;
      const card = projectsGrid.querySelector(`[data-card-id="${id}"]`);
      if (card) {
        card.classList.add('flash');
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => card.classList.remove('flash'), 1900);
      }
    }
  }

  function updateClearButton() {
    clearFilters.hidden = !(
      state.category !== 'all' ||
      state.location !== 'all' ||
      state.eco ||
      state.search.trim()
    );
  }

  function applyFilters() {
    updateClearButton();
    renderFilterTabs();
    renderProjects();
  }

  function resetFilters() {
    state.category = 'all';
    state.location = 'all';
    state.eco = false;
    state.search = '';
    projectSearch.value = '';
    locationFilter.value = 'all';
    ecoFilter.checked = false;
    applyFilters();
  }

  /* ---------- Rendering: verified companies ---------- */

  function companyProjectCount(companyId) {
    return state.projects.filter((project) => project.companyId === companyId).length;
  }

  function companyCardMarkup(company) {
    const publishedCount = companyProjectCount(company.id);
    const desc = (company.description || '').trim() || 'Επαληθευμένη επιχείρηση μέλος του δικτύου BiToBi.';
    const tags = Array.isArray(company.tags) ? company.tags.slice(0, 3) : [];
    return `
      <article class="company-card">
        <div class="cc-top">
          ${avatarMarkup(company.monogram, company.photoUrl)}
          <div class="cc-badges">
            <span class="cc-verified">${icon('shield-check')}Επαληθευμένο email</span>
            ${company.eco ? `<span class="tag-eco">${icon('leaf')}Eco-Verified</span>` : ''}
          </div>
        </div>
        <span class="cc-field">${escapeHtml(company.field || company.sector || 'B2B επιχείρηση')}</span>
        <h3 class="cc-name">${escapeHtml(company.name)}</h3>
        <span class="cc-location">${icon('map-pin')}${escapeHtml(company.city || 'Ελλάδα')}</span>
        <p class="cc-desc">${escapeHtml(desc)}</p>
        ${tags.length ? `<div class="cc-tags">${tags.map((tag) => `<span class="cc-tag">${escapeHtml(tag)}</span>`).join('')}</div>` : ''}
        <div class="cc-stats">
          <div><strong>${publishedCount}</strong><span>${publishedCount === 1 ? 'δημοσιευμένο έργο' : 'δημοσιευμένα έργα'}</span></div>
          <div><strong>${escapeHtml(company.response || '—')}</strong><span>μέση απόκριση</span></div>
        </div>
        <button class="cc-cta" type="button" data-open-company="${company.id}">
          Προβολή Εταιρικού Προφίλ${icon('arrow-right')}
        </button>
      </article>`;
  }

  function renderCompanies() {
    const registered = companies
      .filter((company) => String(company.id).startsWith('profile-'))
      .filter((company) => !state.profile || company.id !== `profile-${state.profile.id}`);

    const visible = registered.slice();
    if (state.profile) {
      const ownId = `profile-${state.profile.id}`;
      const own = companies.find((company) => company.id === ownId);
      if (own) visible.unshift(own);
    }

    updateNetworkStats();

    if (isGuest()) {
      companiesGrid.innerHTML = `
        <div class="empty-state empty-state--locked">
          <span class="empty-state__icon">${icon('lock')}</span>
          <h3>Τα στοιχεία των εταιρειών είναι ορατά μόνο στα μέλη.</h3>
          <p>Συνδεθείτε ή δημιουργήστε εταιρικό προφίλ για να δείτε τα στοιχεία των επαληθευμένων επιχειρήσεων που δημοσιεύουν έργα.</p>
          <div class="empty-state__actions">
            <button class="btn btn--primary btn--sm" type="button" data-open-login data-login-reason="company">Σύνδεση</button>
            <button class="btn btn--ghost btn--sm" type="button" data-open-register>Εγγραφή εταιρείας</button>
          </div>
        </div>`;
      return;
    }

    if (!visible.length) {
      companiesGrid.innerHTML = `
        <div class="empty-state">
          <span class="empty-state__icon">${icon('users')}</span>
          <h3>Οι επαληθευμένες εταιρείες θα εμφανιστούν εδώ.</h3>
          <p>Μόλις μια επιχείρηση δημιουργήσει και επαληθεύσει το προφίλ της, θα εμφανίζεται αυτόματα στο δίκτυο συνεργατών.</p>
        </div>`;
      return;
    }

    companiesGrid.innerHTML = visible.map(companyCardMarkup).join('');
  }

  renderFilterTabs();
  renderProjects();
  renderCompanies();

  /* ---------- Cards & filters interactions ---------- */

  filterTabs.addEventListener('click', (event) => {
    const button = event.target.closest('[data-category]');
    if (!button) return;
    state.category = button.dataset.category;
    applyFilters();
  });

  locationFilter.addEventListener('change', () => {
    state.location = locationFilter.value;
    applyFilters();
  });

  ecoFilter.addEventListener('change', () => {
    state.eco = ecoFilter.checked;
    applyFilters();
  });

  sortProjects.addEventListener('change', () => {
    state.sort = sortProjects.value;
    renderProjects();
  });

  projectSearch.addEventListener('input', () => {
    state.search = projectSearch.value;
    updateClearButton();
    renderProjects();
  });

  clearFilters.addEventListener('click', resetFilters);

  projectsGrid.addEventListener('click', (event) => {
    const clear = event.target.closest('[data-clear-filters]');
    if (clear) {
      resetFilters();
      return;
    }

    const loginInline = event.target.closest('[data-open-login-inline]');
    if (loginInline) {
      openLoginDialog({ pendingAction: { projectId: loginInline.closest('[data-card-id]').dataset.cardId } });
      return;
    }

    const saveButton = event.target.closest('[data-save-project]');
    if (saveButton) {
      const id = saveButton.dataset.saveProject;
      if (state.saved.has(id)) {
        state.saved.delete(id);
        saveButton.classList.remove('is-saved');
        saveButton.setAttribute('aria-pressed', 'false');
        saveButton.setAttribute('aria-label', 'Αποθήκευση έργου');
        showToast('Το έργο αφαιρέθηκε από τα αποθηκευμένα.');
      } else {
        state.saved.add(id);
        saveButton.classList.add('is-saved');
        saveButton.setAttribute('aria-pressed', 'true');
        saveButton.setAttribute('aria-label', 'Αφαίρεση από αποθηκευμένα');
        showToast('Το έργο αποθηκεύτηκε στη λίστα σας.');
      }
      return;
    }

    const attachment = event.target.closest('[data-attachment]');
    if (attachment) {
      showToast('Η λήψη των τεχνικών αρχείων είναι διαθέσιμη μετά τη σύνδεση επαληθευμένης εταιρείας.');
      return;
    }

    const projectButton = event.target.closest('[data-open-project]');
    if (projectButton) openProjectDialog(projectButton.dataset.openProject);
  });

  companiesGrid.addEventListener('click', (event) => {
    const button = event.target.closest('[data-open-company]');
    if (button) openCompanyDialog(button.dataset.openCompany);
  });

  /* ---------- Dialogs & toast ---------- */

  function syncScrollLock() {
    document.body.classList.toggle('no-scroll', Boolean(document.querySelector('dialog[open]')));
  }

  function openDialog(dialog) {
    closeMobileNav();
    if (!dialog || dialog.open) return;
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    syncScrollLock();
  }

  function showToast(message, type = 'success') {
    if (!toastStack) return;
    while (toastStack.children.length >= 3) {
      toastStack.firstElementChild.remove();
    }
    const toast = document.createElement('div');
    toast.className = `toast${type === 'error' ? ' toast--error' : ''}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.innerHTML = `${icon(type === 'error' ? 'alert' : 'check-circle')}<span>${escapeHtml(message)}</span>`;
    toastStack.appendChild(toast);

    if (typeof toastStack.showPopover === 'function') {
      try {
        if (toastStack.matches(':popover-open')) toastStack.hidePopover();
        toastStack.showPopover();
      } catch (error) {
        /* Popover API is unavailable in this browser. */
      }
    }

    requestAnimationFrame(() => toast.classList.add('is-in'));
    setTimeout(() => {
      toast.classList.remove('is-in');
      toast.classList.add('is-out');
      setTimeout(() => {
        toast.remove();
        if (!toastStack.children.length && typeof toastStack.hidePopover === 'function') {
          try { toastStack.hidePopover(); } catch (error) { /* no-op */ }
        }
      }, 240);
    }, 3800);
  }

  $$('dialog').forEach((dialog) => {
    dialog.addEventListener('close', syncScrollLock);
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  });

  /* ---------- Field validation helpers ---------- */

  function showFieldError(input, message) {
    if (!input) return;
    const field = input.closest('.field');
    if (!field) return;
    field.classList.add('has-error');
    const error = field.querySelector('.field__error');
    if (error) error.textContent = message;
    input.setAttribute('aria-invalid', 'true');
  }

  function clearFieldError(input) {
    const field = input?.closest('.field');
    if (!field) return;
    field.classList.remove('has-error');
    input.removeAttribute('aria-invalid');
    const error = field.querySelector('.field__error');
    if (error) error.textContent = '';
  }

  function parseAmount(value) {
    return Number(String(value || '').replace(/[^\d]/g, '')) || 0;
  }

  function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value).trim());
  }

  function offerReference() {
    return `PR-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
  }

  /* ---------- Session, profile & remote projects ---------- */

  const profileForm = $('#profile-form');
  const profileCompany = $('#profile-company');
  const profileSector = $('#profile-sector');
  const profileVat = $('#profile-vat');
  const profileVatMeta = $('#profile-vat-meta');
  const profileCity = $('#profile-city');
  const profilePhone = $('#profile-phone');
  const profileContact = $('#profile-contact');
  const profileDescription = $('#profile-description');
  const profileDescCount = $('#profile-desc-count');
  const profileError = $('#profile-error');
  const profileSave = $('#profile-save');
  const profileLogout = $('#profile-logout');
  const profileEditToggle = $('#profile-edit-toggle');
  const profileEditLock = $('#profile-edit-lock');
  const profileLockState = $('#profile-lock-state');
  const profileUnlock = $('#profile-unlock');
  const profilePassword = $('#profile-password');
  const profileUnlockSubmit = $('#profile-unlock-submit');
  const profileUnlockCancel = $('#profile-unlock-cancel');
  const profileUnlockError = $('#profile-unlock-error');
  const profilePhotoEditor = $('#profile-photo-editor');
  const profilePhotoInput = $('#profile-photo-input');
  const profilePhotoPreview = $('#profile-photo-preview');
  const profilePhotoMonogram = $('#profile-photo-monogram');
  const profilePhotoImage = $('#profile-photo-image');
  const profilePhotoRemove = $('#profile-photo-remove');
  const profilePhotoHint = $('#profile-photo-hint');
  const profileActivity = $('#profile-activity');
  const profileProjectsList = $('#profile-projects-list');
  const profileOffersList = $('#profile-offers-list');
  const profileProjectsCount = $('#profile-projects-count');
  const profileOffersCount = $('#profile-offers-count');
  const profileProjectsPanel = $('#profile-projects-panel');
  const profileOffersPanel = $('#profile-offers-panel');
  const profileChatsPanel = $('#profile-chats-panel');
  const chatDialog = $('#chat-dialog');
  const chatList = $('#chat-list');
  const chatHistory = $('#chat-history');
  const chatMessages = $('#chat-messages');
  const chatText = $('#chat-text');
  const chatSend = $('#chat-send');
  const chatOlder = $('#chat-older');
  const chatError = $('#chat-error');
  const chatStatus = $('#chat-status');
  const accountMonogram = $('#account-monogram');
  const accountName = $('#account-name');
  const accountMeta = $('#account-meta');
  const mobileAccountName = $('#mobile-account-name');
  const profileFields = [
    profileCompany,
    profileSector,
    profileVat,
    profileCity,
    profilePhone,
    profileContact,
    profileDescription,
  ];

  function setFormError(element, message) {
    if (!element) return;
    element.textContent = message || '';
    element.hidden = !message;
  }

  function setButtonBusy(button, busy, label = 'Επεξεργασία…') {
    if (!button) return;
    if (busy) {
      if (!button.dataset.idleHtml) button.dataset.idleHtml = button.innerHTML;
      button.innerHTML = `${icon('clock')}<span>${escapeHtml(label)}</span>`;
      button.disabled = true;
      button.classList.add('is-busy');
    } else {
      if (button.dataset.idleHtml) {
        button.innerHTML = button.dataset.idleHtml;
        delete button.dataset.idleHtml;
      }
      button.disabled = false;
      button.classList.remove('is-busy');
    }
  }

  function clearFormErrors(form) {
    if (!form) return;
    $$('.field', form).forEach((field) => {
      field.classList.remove('has-error');
      const error = $('.field__error', field);
      if (error) error.textContent = '';
    });
    $$('[aria-invalid]', form).forEach((input) => input.removeAttribute('aria-invalid'));
  }

  function syncProfileCompany(profile) {
    if (!profile) return;
    const id = `profile-${profile.id}`;
    let company = companies.find((item) => item.id === id);
    if (!company) {
      company = {
        id,
        name: profile.companyName,
        monogram: profile.initials || 'ΕΤ',
        field: profile.sector || 'B2B επιχείρηση',
        sector: profile.sector || 'B2B επιχείρηση',
        city: profile.city || '',
        taxId: profile.vatDisplay || '',
        photoUrl: profile.photoUrl || '',
        eco: false,
        projectsCount: 0,
        since: profile.createdAt ? new Date(profile.createdAt).getFullYear() : new Date().getFullYear(),
        response: '—',
        repeatRate: '—',
        description: profile.description || '',
        tags: [],
        certifications: ['Επαληθευμένο email'],
        samples: [],
      };
      companies.push(company);
    }
    Object.assign(company, {
      name: profile.companyName || company.name,
      monogram: profile.initials || company.monogram,
      field: profile.sector || company.field,
      sector: profile.sector || company.sector,
      city: profile.city || '',
      taxId: profile.vatDisplay || '',
      photoUrl: profile.photoUrl || '',
      description: profile.description || '',
    });
  }

  function updateProfilePhotoPreview(profile) {
    const pending = state.pendingPhoto;
    const photoUrl = pending === 'remove' ? '' : (typeof pending === 'string' ? pending : (profile?.photoUrl || ''));
    if (profilePhotoImage) {
      profilePhotoImage.hidden = !photoUrl;
      if (photoUrl) profilePhotoImage.src = photoUrl;
      else profilePhotoImage.removeAttribute('src');
    }
    if (profilePhotoMonogram) profilePhotoMonogram.hidden = Boolean(photoUrl);
    if (profilePhotoHint && !profilePhotoHint.dataset.custom) {
      profilePhotoHint.textContent = photoUrl && pending
        ? 'Η νέα φωτογραφία θα αποθηκευτεί μαζί με τις αλλαγές.'
        : 'JPG, PNG ή WebP. Η εικόνα προσαρμόζεται αυτόματα σε τετράγωνο.';
      profilePhotoHint.classList.remove('is-error');
    }
    const heroMonogram = $('#profile-monogram');
    setAvatar(heroMonogram, profile?.initials || 'ΕΤ', photoUrl);
    if (profilePhotoRemove) profilePhotoRemove.disabled = !photoUrl;
  }

  function setProfileEditing(unlocked) {
    profileFields.forEach((field) => {
      if (field) field.disabled = !unlocked;
    });
    if (profileSave) profileSave.hidden = !unlocked;
    if (profileEditLock) profileEditLock.hidden = !unlocked;
    if (profileEditToggle) profileEditToggle.hidden = unlocked;
    if (profilePhotoEditor) profilePhotoEditor.hidden = !unlocked;
    if (profileLockState) {
      profileLockState.classList.toggle('is-unlocked', unlocked);
      profileLockState.innerHTML = unlocked
        ? `${icon('lock', 'icon icon--xs')}Επεξεργασία ενεργή`
        : `${icon('lock', 'icon icon--xs')}Κλειδωμένο`;
    }
    profileForm.classList.toggle('is-locked', !unlocked);
    if (unlocked && profilePhotoHint) {
      delete profilePhotoHint.dataset.custom;
      profilePhotoHint.classList.remove('is-error');
    }
    if (!unlocked) {
      if (profileUnlock) profileUnlock.hidden = true;
      if (profilePassword) profilePassword.value = '';
      if (profileUnlockError) setFormError(profileUnlockError, '');
      clearFieldError(profilePassword);
    }
  }

  async function lockProfileEditing(options = {}) {
    const token = state.editToken;
    const wasUnlocked = Boolean(token);
    state.editToken = null;
    state.editExpiresAt = null;
    state.pendingPhoto = null;
    setProfileEditing(false);
    updateProfilePhotoPreview(state.profile);
    if (profilePhotoInput) profilePhotoInput.value = '';
    if (token && options.notifyServer !== false) {
      try {
        await apiRequest('/api/profile/lock', { method: 'POST', headers: { 'X-Edit-Token': token } });
      } catch (error) {
        /* Το server κλειδώνει ούτως ή άλλως μετά τη λήξη του token. */
      }
    }
    if (wasUnlocked && options.toast) showToast('Το προφίλ κλειδώθηκε.');
  }

  function openUnlockPanel() {
    if (!state.profile) return;
    profileUnlock.hidden = false;
    profilePassword.value = '';
    clearFieldError(profilePassword);
    setFormError(profileUnlockError, '');
    profilePassword.focus({ preventScroll: true });
  }

  function loadImageElement(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Η εικόνα δεν μπορεί να φορτωθεί.'));
      image.src = source;
    });
  }

  async function prepareProfilePhoto(file) {
    if (!file) return null;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      throw new Error('Επιλέξτε εικόνα JPG, PNG ή WebP.');
    }
    if (file.size > 8 * 1024 * 1024) {
      throw new Error('Η αρχική εικόνα δεν μπορεί να ξεπερνά τα 8 MB.');
    }
    const source = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Η ανάγνωση της εικόνας απέτυχε.'));
      reader.readAsDataURL(file);
    });
    const image = await loadImageElement(source);
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, size, size);
    const scale = Math.max(size / image.width, size / image.height);
    const drawWidth = image.width * scale;
    const drawHeight = image.height * scale;
    context.drawImage(image, (size - drawWidth) / 2, (size - drawHeight) / 2, drawWidth, drawHeight);
    return canvas.toDataURL('image/jpeg', 0.86);
  }

  function profileCompanyIds(profile) {
    const ids = new Set();
    if (!profile) return ids;
    ids.add(`profile-${profile.id}`);
    if (profile.email === 'demo@archeton.gr') ids.add('demo');
    const match = companies.find((company) => (
      normalize(company.name) === normalize(profile.companyName) ||
      (profile.vatDisplay && company.taxId === profile.vatDisplay)
    ));
    if (match) ids.add(match.id);
    return ids;
  }

  function hydrateRemoteProject(raw) {
    if (!raw) return null;
    const companyData = !isGuest() && !raw.company?.masked ? raw.company : null;
    const companyId = companyData?.id || null;
    if (companyId && !companies.some((item) => item.id === companyId)) {
      companies.push({
        id: companyId,
        name: companyData.name || 'Επιχείρηση μέλους',
        monogram: companyData.initials || companyData.monogram || 'ΕΤ',
        field: companyData.sector || 'B2B επιχείρηση',
        sector: companyData.sector || 'B2B επιχείρηση',
        city: companyData.city || '',
        taxId: companyData.taxId || '',
        photoUrl: companyData.photoUrl || '',
        eco: false,
        projectsCount: 1,
        since: companyData.since || new Date().getFullYear(),
        response: '—',
        repeatRate: '—',
        description: companyData.description || '',
        tags: [],
        certifications: ['Επαληθευμένο email'],
        samples: [],
      });
    }

    return {
      ...raw,
      isRemote: true,
      dbId: Number(raw.dbId) || null,
      photos: (Array.isArray(raw.photos) ? raw.photos : [])
        .filter((photo) => photo && photo.url)
        .map((photo) => ({ id: Number(photo.id) || 0, url: String(photo.url) })),
      attachmentCount: Number(raw.attachmentCount) || raw.attachments?.length || 0,
      attachments: (companyData && Array.isArray(raw.attachments) ? raw.attachments : []).map((file) => ({
        ...file,
        size: file.size || (file.bytes ? formatFileSize(file.bytes) : 'Αρχείο'),
      })),
      company: companyData,
      ownerProfileId: Number(companyData?.profileId) || null,
      companyId,
      postedAt: Number(raw.postedAt) || Date.parse(raw.postedAt) || Date.now(),
      deliveryDate: raw.deliveryDate || new Date(Date.now() + 30 * DAY).toISOString(),
      bidsDeadline: raw.bidsDeadline || new Date(Date.now() + 14 * DAY).toISOString(),
      materialsList: Array.isArray(raw.materialsList) ? raw.materialsList : [],
      requirements: Array.isArray(raw.requirements) ? raw.requirements : [],
    };
  }

  function updatePosterIdentity(profile) {
    if (!profile) return;
    const posterInitials = $('#poster-initials');
    const posterCompany = $('#poster-company');
    const posterVat = $('#poster-vat');
    setAvatar(posterInitials, profile.initials, profile.photoUrl);
    if (posterCompany) posterCompany.textContent = profile.companyName;
    if (posterVat) posterVat.textContent = 'Επαληθευμένο email επιχείρησης';
  }

  function renderProfileDashboard(profile) {
    if (!profile) return;
    syncProfileCompany(profile);
    profileCompany.value = profile.companyName || '';
    profileVat.value = profile.vat || '';
    profileCity.value = profile.city || '';
    profilePhone.value = profile.phone || '';
    profileContact.value = profile.contactName || '';
    profileDescription.value = profile.description || '';
    profileDescCount.textContent = `${profileDescription.value.length} / 1.200`;

    if (profile.sector && !Array.from(profileSector.options).some((option) => option.value === profile.sector)) {
      profileSector.add(new Option(profile.sector, profile.sector));
    }
    profileSector.value = profile.sector || '';

    setAvatar($('#profile-monogram'), profile.initials, profile.photoUrl);
    setAvatar(accountMonogram, profile.initials, profile.photoUrl);
    setAvatar($('#poster-initials'), profile.initials, profile.photoUrl);
    updateProfilePhotoPreview(profile);
    $('#profile-display-name').textContent = profile.companyName;
    $('#profile-display-sector').textContent = [profile.sector, profile.city].filter(Boolean).join(' · ') || 'Επαληθευμένη B2B επιχείρηση';
    const vatLabel = profile.vatDisplay || profile.vat || '';
    $('#profile-display-vat').textContent = vatLabel || '—';
    if (profileVatMeta) profileVatMeta.hidden = !vatLabel;
    $('#profile-display-since').textContent = profile.memberSince || '—';
    $('#profile-display-reference').textContent = profile.reference || '—';
    $('#profile-display-email').textContent = profile.email || '—';

    const companyIds = profileCompanyIds(profile);
    const projectCount = state.projects.filter((project) => companyIds.has(project.companyId)).length;
    $('#profile-display-projects').textContent = String(projectCount);
    renderCompanies();
    renderProjects();
  }

  function setProfileTab(tab) {
    state.profileTab = ['offers', 'chats'].includes(tab) ? tab : 'projects';
    $$('[data-profile-tab]', profileDialog).forEach((button) => {
      const active = button.dataset.profileTab === state.profileTab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    });
    if (profileProjectsPanel) profileProjectsPanel.hidden = state.profileTab !== 'projects';
    if (profileOffersPanel) profileOffersPanel.hidden = state.profileTab !== 'offers';
    profileChatsPanel.hidden = state.profileTab !== 'chats';
  }

  function receivedOfferMarkup(offer) {
    const company = offer.company || {};
    const contact = [];
    if (company.contactName) contact.push(`<span>${escapeHtml(company.contactName)}</span>`);
    if (company.email) contact.push(`<a href="mailto:${escapeHtml(company.email)}">${icon('mail')}${escapeHtml(company.email)}</a>`);
    if (company.phone) contact.push(`<a href="tel:${escapeHtml(company.phone)}">${icon('phone')}${escapeHtml(company.phone)}</a>`);
    return `
      <article class="pa-offer">
        <div class="pa-offer__top">
          <div class="pa-offer__company">
            ${avatarMarkup(company.initials, company.photoUrl, 'monogram monogram--sm')}
            <span>
              <strong>${escapeHtml(company.name || 'Επιχείρηση')}</strong>
              <small>${escapeHtml([company.city, company.vatDisplay].filter(Boolean).join(' · '))}</small>
            </span>
          </div>
          <div class="pa-offer__price">
            <strong>${euro(offer.price)}</strong>
            <small>${delayText(offer.weeks)}</small>
          </div>
        </div>
        <p class="pa-offer__note">${escapeHtml(offer.note)}</p>
        <div class="pa-offer__foot">
          <div class="pa-offer__contact">${contact.join('') || '<span>Τα στοιχεία επικοινωνίας είναι διαθέσιμα στο προφίλ της επιχείρησης.</span>'}</div>
          <time>${formatDate(offer.updatedAt)} · ${escapeHtml(offer.id)}</time>
        </div>
        <div class="pa-offer__actions">
          <button class="btn btn--ghost btn--sm" type="button" data-offer-profile="${Number(company.profileId)}">
            Προβολή εταιρικού προφίλ${icon('arrow-up-right')}
          </button>
          <button class="btn btn--primary btn--sm" type="button" data-offer-chat="${Number(company.profileId)}">
            ${icon('send')}Αποστολή μηνύματος
          </button>
        </div>
      </article>`;
  }

  function profileProjectMarkup(project) {
    const category = CATEGORIES[project.category] || {};
    const offers = Array.isArray(project.receivedOffers) ? project.receivedOffers : [];
    return `
      <article class="pa-project">
        <div class="pa-project__head">
          <div class="pa-project__copy">
            <div class="pa-project__meta">
              <span class="tag-cat">${icon(category.icon || 'briefcase')}${escapeHtml(category.label || 'Έργο')}</span>
              <span>#${escapeHtml(project.id)}</span>
              <span>${formatDate(project.postedAt)}</span>
            </div>
            <h4><button type="button" data-profile-open-project="${escapeHtml(project.id)}">${escapeHtml(project.title)}</button></h4>
            <p>${budgetLabel(project.budgetMin, project.budgetMax)} · ${escapeHtml(project.location)} · ${offers.length} ${offers.length === 1 ? 'προσφορά' : 'προσφορές'}</p>
          </div>
          <button class="btn btn--ghost btn--sm" type="button" data-profile-open-project="${escapeHtml(project.id)}">Προβολή αγγελίας</button>
        </div>
        <div class="pa-offers">
          <div class="pa-offers__head"><strong>Προσφορές που λάβατε</strong><span>${offers.length}</span></div>
          ${offers.length
            ? offers.map(receivedOfferMarkup).join('')
            : '<p class="pa-empty">Δεν έχουν υποβληθεί προσφορές ακόμη. Η αγγελία είναι ενεργή και ορατή στα μέλη του δικτύου.</p>'}
        </div>
      </article>`;
  }

  function sentOfferMarkup(offer) {
    const project = offer.project || {};
    const category = CATEGORIES[project.category] || {};
    return `
      <article class="pa-sent">
        <div class="pa-sent__head">
          <span class="tag-cat">${icon(category.icon || 'briefcase')}${escapeHtml(category.label || 'Έργο')}</span>
          <time>${formatDate(offer.updatedAt)}</time>
        </div>
        <h4><button type="button" data-profile-open-project="${escapeHtml(offer.projectId)}">${escapeHtml(project.title || 'Αγγελία')}</button></h4>
        <p class="pa-sent__meta">${escapeHtml(project.ownerName || 'Επιχείρηση')} · ${escapeHtml(project.location || '')} · ${budgetLabel(project.budgetMin, project.budgetMax)}</p>
        <div class="pa-sent__figures">
          <span>Προσφορά <strong>${euro(offer.price)}</strong></span>
          <span>Παράδοση <strong>${delayText(offer.weeks)}</strong></span>
        </div>
        <p class="pa-sent__note">${escapeHtml(offer.note)}</p>
        <div class="pa-sent__foot">
          <span class="pa-sent__ref">Αρ. προσφοράς ${escapeHtml(offer.id)}</span>
          <button class="text-button" type="button" data-profile-open-project="${escapeHtml(offer.projectId)}">Προβολή &amp; ενημέρωση${icon('arrow-right')}</button>
        </div>
      </article>`;
  }

  function renderProfileActivity() {
    if (!profileProjectsList || !profileOffersList) return;
    const myProjects = Array.isArray(state.dashboard?.myProjects) ? state.dashboard.myProjects : [];
    const sentOffers = Array.isArray(state.dashboard?.sentOffers) ? state.dashboard.sentOffers : [];
    if (profileProjectsCount) profileProjectsCount.textContent = String(myProjects.length);
    if (profileOffersCount) profileOffersCount.textContent = String(sentOffers.length);

    profileProjectsList.innerHTML = myProjects.length
      ? myProjects.map(profileProjectMarkup).join('')
      : `<div class="pa-empty-state">
          <span class="pa-empty-state__icon">${icon('briefcase')}</span>
          <p>Δεν έχετε δημοσιεύσει αγγελία ακόμη. Δημοσιεύστε το πρώτο σας έργο και λάβετε προσφορές από το δίκτυο.</p>
          <button class="btn btn--primary btn--sm" type="button" data-profile-new-post>${icon('plus')}Δημοσίευση αγγελίας</button>
        </div>`;

    profileOffersList.innerHTML = sentOffers.length
      ? sentOffers.map(sentOfferMarkup).join('')
      : `<div class="pa-empty-state">
          <span class="pa-empty-state__icon">${icon('send')}</span>
          <p>Δεν έχετε υποβάλει προσφορά ακόμη. Περιηγηθείτε στις ενεργές αγγελίες και στείλτε την πρότασή σας.</p>
          <button class="btn btn--ghost btn--sm" type="button" data-profile-browse>Περιήγηση αγγελιών</button>
        </div>`;

    setProfileTab(state.profileTab);
  }

  async function loadProfileOffers() {
    if (!state.profile) {
      state.dashboard = { myProjects: [], sentOffers: [] };
      state.bids.clear();
      renderProfileActivity();
      return;
    }
    const profile = state.profile;
    try {
      const payload = await apiRequest('/api/profile/offers');
      if (state.profile !== profile) return;
      state.dashboard = {
        myProjects: (Array.isArray(payload?.myProjects) ? payload.myProjects : [])
          .map(hydrateRemoteProject)
          .filter(Boolean),
        sentOffers: Array.isArray(payload?.sentOffers) ? payload.sentOffers : [],
      };
      state.bids.clear();
      state.dashboard.sentOffers.forEach((offer) => {
        state.bids.set(offer.projectId, {
          price: offer.price,
          weeks: offer.weeks,
          note: offer.note,
          cert: Boolean(offer.cert),
          ref: offer.id,
          submittedAt: Date.parse(offer.updatedAt) || Date.now(),
        });
      });
      renderProfileActivity();
      renderProjects();
    } catch (error) {
      if (error.status === 401 && state.profile === profile) setAuthProfile(null);
      else if (error.status !== 401) console.warn('Offers could not be loaded:', error.message);
    }
  }

  function renderAuthState() {
    const profile = state.profile;
    const isAuthenticated = Boolean(profile);
    headerLogin.hidden = isAuthenticated;
    headerAccount.hidden = !isAuthenticated;
    mobileLogin.hidden = isAuthenticated;
    mobileAccount.hidden = !isAuthenticated;
    footerLogin.hidden = isAuthenticated;
    footerAccount.hidden = !isAuthenticated;
    document.body.classList.toggle('is-authenticated', isAuthenticated);
    projectSearch.placeholder = isAuthenticated ? 'Αναζήτηση σε τίτλο, εταιρεία ή υλικό…' : 'Αναζήτηση σε τίτλο, περιγραφή ή υλικό…';

    if (!profile) {
      setAvatar(accountMonogram, '—', '');
      accountName.textContent = 'Εταιρικό προφίλ';
      accountMeta.textContent = 'Επαληθευμένο email';
      mobileAccountName.textContent = 'Το προφίλ μου';
      return;
    }

    setAvatar(accountMonogram, profile.initials, profile.photoUrl);
    accountName.textContent = profile.companyName;
    accountMeta.textContent = 'Email επαληθευμένο';
    mobileAccountName.textContent = 'Το προφίλ μου';
    updatePosterIdentity(profile);
    renderProfileDashboard(profile);
  }

  function setAuthProfile(profile) {
    const previousId = state.profile?.id || null;
    state.profile = profile || null;
    if (previousId && !state.profile) {
      clearChats();
      state.profileTab = 'projects';
      state.publicCompanyCount = new Set(state.projects.map((project) => project.companyId).filter(Boolean)).size;
      companies.length = 0;
      state.projects = state.projects.map(hydrateRemoteProject);
      for (const dialog of [projectDialog, companyDialog, profileDialog, postDialog]) {
        if (dialog.open) dialog.close();
      }
      projectDialogContent.replaceChildren();
      companyDialogContent.replaceChildren();
      toastStack?.replaceChildren();
      profileForm.reset();
      lockProfileEditing({ notifyServer: false });
      setAvatar($('#poster-initials'), 'ΕΤ', '');
      $('#poster-company').textContent = '';
      $$('[id^="profile-display-"]').forEach((element) => { element.textContent = ''; });
      loginSuccessCompany.textContent = '';
      loginEmail.value = '';
    }
    renderAuthState();
    const nextId = state.profile?.id || null;
    if (!state.profile || String(previousId) !== String(nextId)) {
      loadProfileOffers();
    }
    if (previousId && !state.profile) {
      renderProjects();
      renderCompanies();
    }
  }

  async function openProfileDialog() {
    if (!state.profile) {
      openLoginDialog({ pendingAction: null });
      return;
    }
    await lockProfileEditing({ notifyServer: true });
    clearFormErrors(profileForm);
    setFormError(profileError, '');
    await loadProfileOffers();
    if (!state.profile) return;
    renderProfileDashboard(state.profile);
    setProfileEditing(false);
    openDialog(profileDialog);
    refreshInbox();
  }

  async function loadSession() {
    try {
      const payload = await apiRequest('/api/auth/me');
      setAuthProfile(payload?.profile || null);
    } catch (error) {
      if (error.status && error.status !== 401) console.warn('Session check failed:', error.message);
      setAuthProfile(null);
    } finally {
      state.authReady = true;
    }
  }

  async function loadRemoteProjects() {
    const profile = state.profile;
    try {
      const payload = await apiRequest('/api/projects');
      if (profile !== state.profile) return;
      state.publicCompanyCount = Number(payload.companyCount) || 0;
      if (profile && payload.projects?.some((project) => project.company?.masked)) setAuthProfile(null);
      companies.length = 0;
      if (state.profile) syncProfileCompany(state.profile);
      const remote = (Array.isArray(payload?.projects) ? payload.projects : [])
        .map(hydrateRemoteProject)
        .filter(Boolean);
      state.projects = remote;
      renderFilterTabs();
      renderProjects();
      renderCompanies();
      if (state.profile) renderProfileDashboard(state.profile);
    } catch (error) {
      if (profile !== state.profile) return;
      console.warn('Projects could not be loaded:', error.message);
      state.publicCompanyCount = 0;
      companies.length = 0;
      if (state.profile) syncProfileCompany(state.profile);
      state.projects = [];
      renderFilterTabs();
      renderProjects();
      renderCompanies();
    }
  }

  async function bootstrapAuth() {
    await loadSession();
    await loadRemoteProjects();
  }

  profileDescription.addEventListener('input', () => {
    profileDescCount.textContent = `${profileDescription.value.length} / 1.200`;
  });

  profileVat.addEventListener('input', () => {
    const digits = profileVat.value.replace(/\D/g, '').slice(0, 9);
    if (profileVat.value !== digits) profileVat.value = digits;
  });

  profileForm.addEventListener('input', (event) => clearFieldError(event.target));
  profileForm.addEventListener('change', (event) => clearFieldError(event.target));

  async function requestProfileUnlock() {
    if (!state.profile) return;
    const password = profilePassword.value;
    if (!password.trim()) {
      showFieldError(profilePassword, 'Συμπληρώστε τον κωδικό πρόσβασης.');
      profilePassword.focus();
      return;
    }
    clearFieldError(profilePassword);
    setFormError(profileUnlockError, '');
    setButtonBusy(profileUnlockSubmit, true, 'Έλεγχος…');
    try {
      const payload = await apiRequest('/api/profile/unlock', {
        method: 'POST',
        body: { password },
      });
      state.editToken = payload.editToken;
      state.editExpiresAt = payload.expiresAt;
      setProfileEditing(true);
      profileUnlock.hidden = true;
      profilePassword.value = '';
      updateProfilePhotoPreview(state.profile);
      showToast('Η επεξεργασία ξεκλείδωσε για 15 λεπτά.');
      profileCompany.focus({ preventScroll: true });
    } catch (error) {
      if (error.status === 401) {
        setAuthProfile(null);
        profileDialog.close();
        openLoginDialog({ pendingAction: null });
        showToast('Η συνεδρία έληξε. Συνδεθείτε ξανά.', 'error');
      } else if (error.field === 'password') {
        showFieldError(profilePassword, error.message);
        profilePassword.focus();
      } else {
        setFormError(profileUnlockError, error.message);
      }
    } finally {
      setButtonBusy(profileUnlockSubmit, false);
    }
  }

  profileEditToggle.addEventListener('click', () => openUnlockPanel());
  profileUnlockSubmit.addEventListener('click', requestProfileUnlock);
  profileUnlockCancel.addEventListener('click', () => {
    profileUnlock.hidden = true;
    profilePassword.value = '';
    clearFieldError(profilePassword);
    setFormError(profileUnlockError, '');
  });
  profilePassword.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      requestProfileUnlock();
    }
  });
  profileEditLock.addEventListener('click', () => {
    lockProfileEditing({ notifyServer: true, toast: true });
  });

  profilePhotoInput.addEventListener('change', async () => {
    const file = profilePhotoInput.files?.[0];
    if (!file) return;
    if (profilePhotoHint) {
      delete profilePhotoHint.dataset.custom;
      profilePhotoHint.classList.remove('is-error');
      profilePhotoHint.textContent = 'Επεξεργασία εικόνας…';
    }
    try {
      const dataUrl = await prepareProfilePhoto(file);
      state.pendingPhoto = dataUrl;
      updateProfilePhotoPreview(state.profile);
      showToast('Η φωτογραφία είναι έτοιμη. Πατήστε «Αποθήκευση αλλαγών».');
    } catch (error) {
      state.pendingPhoto = null;
      updateProfilePhotoPreview(state.profile);
      if (profilePhotoHint) {
        profilePhotoHint.dataset.custom = '1';
        profilePhotoHint.textContent = error.message;
        profilePhotoHint.classList.add('is-error');
      }
      showToast(error.message, 'error');
    } finally {
      profilePhotoInput.value = '';
    }
  });

  profilePhotoRemove.addEventListener('click', () => {
    state.pendingPhoto = 'remove';
    updateProfilePhotoPreview(state.profile);
    showToast('Η φωτογραφία θα αφαιρεθεί με την αποθήκευση.');
  });

  profileDialog.addEventListener('close', () => {
    clearTimeout(inboxTimer);
    lockProfileEditing({ notifyServer: true });
  });

  async function openProjectFromProfile(projectId) {
    profileDialog.close();
    let project = state.projects.find((item) => item.id === projectId);
    if (!project) {
      await loadRemoteProjects();
      project = state.projects.find((item) => item.id === projectId);
    }
    if (!project) {
      showToast('Η αγγελία δεν είναι διαθέσιμη αυτή τη στιγμή.', 'error');
      return;
    }
    setTimeout(() => openProjectDialog(projectId), 90);
  }

  profileDialog.addEventListener('click', (event) => {
    if (event.target.closest('[data-show-inbox]')) {
      showInbox();
      return;
    }
    const offerAction = event.target.closest('[data-offer-profile], [data-offer-chat]');
    if (offerAction) {
      const id = Number(offerAction.dataset.offerProfile || offerAction.dataset.offerChat);
      const company = state.dashboard.myProjects.flatMap((project) => project.receivedOffers || [])
        .find((offer) => Number(offer.company?.profileId) === id)?.company;
      if (!company) return;
      if (offerAction.hasAttribute('data-offer-chat')) openChat(company);
      else openCompanyDialog(`profile-${id}`, company);
      return;
    }
    const tab = event.target.closest('[data-profile-tab]');
    if (tab) {
      setProfileTab(tab.dataset.profileTab);
      if (state.profileTab === 'chats') refreshInbox();
      return;
    }

    const projectLink = event.target.closest('[data-profile-open-project]');
    if (projectLink) {
      openProjectFromProfile(projectLink.dataset.profileOpenProject);
      return;
    }

    if (event.target.closest('[data-profile-new-post]')) {
      profileDialog.close();
      setTimeout(() => openPostDialog(), 90);
      return;
    }

    if (event.target.closest('[data-profile-browse]')) {
      profileDialog.close();
      setProfileTab('projects');
      setTimeout(() => {
        document.getElementById('projects')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    }
  });

  profileForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!state.profile) {
      profileDialog.close();
      openLoginDialog({ pendingAction: null });
      return;
    }
    if (!state.editToken) {
      openUnlockPanel();
      showToast('Επιβεβαιώστε τον κωδικό πρόσβασης για να επεξεργαστείτε το προφίλ.', 'error');
      return;
    }

    let firstInvalid = null;
    const fail = (input, message) => {
      showFieldError(input, message);
      if (!firstInvalid) firstInvalid = input;
    };

    const companyName = profileCompany.value.trim();
    const phone = profilePhone.value.trim();
    const contactName = profileContact.value.trim();
    const description = profileDescription.value.trim();
    const vat = profileVat.value.replace(/\D/g, '').slice(0, 9);

    if (companyName.length < 3) fail(profileCompany, 'Η επωνυμία πρέπει να έχει τουλάχιστον 3 χαρακτήρες.');
    if (!profileSector.value) fail(profileSector, 'Επιλέξτε κατηγορία δραστηριότητας.');
    if (vat && vat.length !== 9) fail(profileVat, 'Το ΑΦΜ πρέπει να έχει 9 ψηφία ή να μείνει κενό.');
    if (phone.replace(/\D/g, '').length < 10) fail(profilePhone, 'Συμπληρώστε έγκυρο τηλέφωνο επικοινωνίας.');
    if (contactName.length < 3) fail(profileContact, 'Συμπληρώστε τον υπεύθυνο επικοινωνίας.');
    if (description.length > 1200) fail(profileDescription, 'Η περιγραφή δεν μπορεί να ξεπερνά τους 1.200 χαρακτήρες.');

    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    setFormError(profileError, '');
    if (profilePhotoHint) {
      delete profilePhotoHint.dataset.custom;
      profilePhotoHint.classList.remove('is-error');
    }
    setButtonBusy(profileSave, true, 'Αποθήκευση…');
    try {
      const body = {
        companyName,
        sector: profileSector.value,
        vat,
        city: profileCity.value.trim(),
        phone,
        contactName,
        description,
      };
      if (state.pendingPhoto === 'remove') {
        body.removePhoto = true;
      } else if (typeof state.pendingPhoto === 'string') {
        body.photo = state.pendingPhoto;
      }
      const payload = await apiRequest('/api/profile', {
        method: 'PUT',
        headers: { 'X-Edit-Token': state.editToken },
        body,
      });
      setAuthProfile(payload.profile);
      setFormError(profileError, '');
      showToast(payload?.message || 'Το προφίλ ενημερώθηκε.');
      await loadRemoteProjects();
      renderProfileDashboard(payload.profile);
      await lockProfileEditing({ notifyServer: true });
      setProfileEditing(false);
    } catch (error) {
      if (error.status === 401) {
        setAuthProfile(null);
        profileDialog.close();
        openLoginDialog({ pendingAction: null });
        showToast('Η συνεδρία έληξε. Συνδεθείτε ξανά.', 'error');
      } else if (error.field === 'editToken') {
        state.editToken = null;
        setProfileEditing(false);
        openUnlockPanel();
        showToast(error.message, 'error');
      } else if (error.field === 'photo') {
        profilePhotoHint.dataset.custom = '1';
        profilePhotoHint.textContent = error.message;
        profilePhotoHint.classList.add('is-error');
        showToast(error.message, 'error');
      } else if (error.field) {
        const fieldMap = {
          companyName: profileCompany,
          sector: profileSector,
          vat: profileVat,
          city: profileCity,
          phone: profilePhone,
          contactName: profileContact,
          description: profileDescription,
        };
        const input = fieldMap[error.field];
        if (input) {
          showFieldError(input, error.message);
          input.focus();
        } else {
          setFormError(profileError, error.message);
        }
      } else {
        setFormError(profileError, error.message);
      }
    } finally {
      setButtonBusy(profileSave, false);
    }
  });

  const sessionEvents = typeof BroadcastChannel === 'function' ? new BroadcastChannel('bitobi-session') : null;
  sessionEvents?.addEventListener('message', ({ data }) => {
    if (data === 'logout' && state.profile) setAuthProfile(null);
  });

  profileLogout.addEventListener('click', async () => {
    setButtonBusy(profileLogout, true, 'Αποσύνδεση…');
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch (error) {
      if (error.status !== 401) {
        setButtonBusy(profileLogout, false);
        showToast('Η αποσύνδεση απέτυχε. Δοκιμάστε ξανά.', 'error');
        return;
      }
    }
    setAuthProfile(null);
    sessionEvents?.postMessage('logout');
    clearFormErrors(profileForm);
    setFormError(profileError, '');
    setButtonBusy(profileLogout, false);
    showToast('Αποσυνδεθήκατε από τον εταιρικό λογαριασμό.');
  });

  /* ---------- Project details & bidding ---------- */

  function projectDialogMarkup(project, company) {
    const category = CATEGORIES[project.category] || CATEGORIES.lighting;
    const guest = isGuest();
    const displayCompany = guest ? demoCompany : company;
    const bid = state.bids.get(project.id);
    const offersText = project.offers === 1
      ? 'εταιρεία έχει υποβάλει προσφορά'
      : 'εταιρείες έχουν υποβάλει προσφορά';
    const faces = ['Α', 'Μ', 'Τ'].slice(0, Math.min(project.offers, 3))
      .map((initial, index) => `<span class="bid-face${index === 1 ? ' bid-face--brass' : index === 2 ? ' bid-face--forest' : ''}">${initial}</span>`)
      .join('');
    const weekChoices = Array.from(new Set([1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 20, 24, Number(project.deliveryWeeks) || 1, bid?.weeks].filter(Boolean)))
      .sort((a, b) => a - b);
    const selectedWeeks = bid?.weeks || project.deliveryWeeks;
    const materials = project.materialsList?.length
      ? project.materialsList
      : String(project.materials || '').split(/[,·]/).map((item) => item.trim()).filter(Boolean);
    const files = project.attachments || [];
    const photos = project.photos || [];
    const isRemote = project.isRemote === true;
    const isOwner = Boolean(state.profile && project.ownerProfileId && Number(project.ownerProfileId) === Number(state.profile.id));
    const postedLabel = relativeTime(project.postedAt);
    const canBid = isRemote && !isOwner && Boolean(state.profile);
    const bidHeading = !isRemote
      ? 'Ενδεικτική αγγελία'
      : isOwner
        ? 'Η αγγελία σας'
        : !state.profile
          ? 'Σύνδεση για προσφορά'
          : (bid ? 'Ενημέρωση προσφοράς' : 'Υποβολή προσφοράς');
    const bidIntro = !isRemote
      ? 'Η αγγελία ανήκει στις ενδεικτικές καταχωρίσεις του δικτύου. Οι προσφορές και οι λήψεις αρχείων ενεργοποιούνται σε αγγελίες που δημοσιεύουν μέλη.'
      : isOwner
        ? 'Οι προσφορές που λαμβάνετε για αυτή την αγγελία εμφανίζονται στο προφίλ σας, μαζί με τα στοιχεία επικοινωνίας κάθε επιχείρησης.'
        : !state.profile
          ? 'Συνδεθείτε με τον εταιρικό σας λογαριασμό για να δείτε τα στοιχεία επικοινωνίας και να υποβάλετε προσφορά.'
          : 'Στείλτε εξατομικευμένη πρόταση απευθείας στην εταιρεία που δημοσίευσε το έργο.';
    const bidPanel = !isRemote
      ? `<div class="bid-unavailable">${icon('info')}<span>Οι ενδεικτικές αγγελίες δεν δέχονται προσφορές. Δημοσιεύστε δική σας αγγελία για να λάβετε πραγματικές προσφορές.</span><button class="btn btn--primary btn--sm" type="button" data-open-post-inline>Δημοσίευση αγγελίας</button></div>`
      : isOwner
        ? `<div class="bid-unavailable">${icon('users')}<span>Έχετε δημοσιεύσει αυτή την αγγελία. Δείτε τις προσφορές που έχετε λάβει στην κατηγορία «Οι αγγελίες μου».</span><button class="btn btn--primary btn--sm" type="button" data-open-profile-inline>Προβολή προσφορών</button></div>`
        : !state.profile
          ? `<div class="bid-unavailable">${icon('lock')}<span>Η υποβολή προσφοράς και η λήψη αρχείων απαιτούν ενεργό εταιρικό λογαριασμό.</span><button class="btn btn--primary btn--sm" type="button" data-open-login-inline>Σύνδεση / Εγγραφή</button></div>`
          : `<div class="bid-existing" id="bid-existing"${bid ? '' : ' hidden'}>
                ${icon('check-circle')}Έχετε ήδη υποβάλει προσφορά. Μπορείτε να την ενημερώσετε παρακάτω.
              </div>
              <form class="bid-form" id="bid-form" novalidate>
                <div class="bid-form__row">
                  <div class="field">
                    <label class="label" for="bid-price">Προσφορά (χωρίς ΦΠΑ) <span class="label__req">*</span></label>
                    <div class="input-affix">
                      <span>€</span>
                      <input class="input" id="bid-price" name="price" type="text" inputmode="numeric" placeholder="${project.budgetMax ? formatAmount(project.budgetMax) : '7.200'}" value="${bid ? formatAmount(bid.price) : ''}" autocomplete="off">
                    </div>
                    <p class="field__error"></p>
                  </div>
                  <div class="field">
                    <label class="label" for="bid-weeks">Παράδοση <span class="label__req">*</span></label>
                    <div class="select-wrap">
                      <select class="input" id="bid-weeks" name="weeks">
                        ${weekChoices.map((weeks) => `<option value="${weeks}"${Number(selectedWeeks) === weeks ? ' selected' : ''}>${delayText(weeks)}</option>`).join('')}
                      </select>
                      <svg class="icon select-wrap__chevron"><use href="#i-chevron-down"/></svg>
                    </div>
                    <p class="field__error"></p>
                  </div>
                </div>

                <div class="field">
                  <label class="label" for="bid-note">Σημείωση προς την εταιρεία <span class="label__req">*</span></label>
                  <textarea class="input input--textarea" id="bid-note" name="note" rows="3" maxlength="600" placeholder="Περιγράψτε την προσέγγισή σας, την εμπειρία σας σε αντίστοιχα έργα και τυχόν επιφυλάξεις.">${bid ? escapeHtml(bid.note) : ''}</textarea>
                  <span class="field__hint">Ελάχιστοι 20 χαρακτήρες. Η προσφορά είναι ορατή μόνο στην εταιρεία.</span>
                  <p class="field__error"></p>
                </div>

                ${project.eco ? `
                  <div class="field">
                    <label class="consent" for="bid-cert">
                      <input id="bid-cert" type="checkbox"${bid?.cert ? ' checked' : ''}>
                      <span class="consent__box">${icon('check')}</span>
                      <span>Τα υλικά και η μέθοδος παραγωγής πληρούν τις ζητούμενες Eco-Verified προδιαγραφές.</span>
                    </label>
                    <p class="field__error"></p>
                  </div>` : ''}

                <button class="btn btn--primary btn--block" type="submit">
                  ${bid ? 'Ενημέρωση Προσφοράς' : 'Υποβολή Προσφοράς'}${icon('arrow-right')}
                </button>
                <p class="bid-fineprint">${icon('lock')}Χωρίς χρέωση υποβολής. Τα στοιχεία σας κοινοποιούνται μόνο στην εταιρεία που δημοσίευσε το έργο.</p>
              </form>

              <div class="bid-success" id="bid-success" hidden>
                <span class="success-mark success-mark--sm">${icon('check')}</span>
                <h4>Η προσφορά σας υποβλήθηκε.</h4>
                <p>Η εταιρεία θα αξιολογήσει την πρότασή σας και θα επικοινωνήσει μαζί σας μέσω της πλατφόρμας.</p>
                <div class="bid-success__summary">
                  <div><small>Προσφορά</small><strong data-bid-success-price>—</strong></div>
                  <div><small>Παράδοση</small><strong data-bid-success-weeks>—</strong></div>
                </div>
                <p class="bid-ref">Αρ. προσφοράς <strong data-bid-success-ref>—</strong></p>
                <button class="btn btn--ghost" type="button" data-close-dialog>Κλείσιμο</button>
              </div>`;

    return `
      <div class="pd">
        <header class="pd-head">
          <div class="pd-head__meta">
            <span class="tag-cat">${icon(category.icon)}${category.label}</span>
            <span class="pd-id">Αγγελία #${escapeHtml(project.id)}</span>
            <span class="pd-posted">${postedLabel}</span>
          </div>
          <h2 class="pd-title" id="project-dialog-title">${escapeHtml(project.title)}</h2>
          <div class="pd-company${guest ? ' pd-company--locked' : ''}">
            ${guest
              ? `<span class="monogram pc-poster__lock">${icon('lock', 'icon icon--sm')}</span>`
              : avatarMarkup(displayCompany.monogram, displayCompany.photoUrl)}
            <span class="pd-company__body">
              <span class="pd-company__name">${escapeHtml(displayCompany.name)}${icon('shield-check')}</span>
              <span class="pd-company__meta">${guest
                ? 'Μόνο τα συνδεδεμένα μέλη βλέπουν τα στοιχεία της.'
                : `Επαληθευμένη επιχείρηση · ${escapeHtml(displayCompany.city || 'Ελλάδα')}${displayCompany.taxId ? ` · ΑΦΜ ${escapeHtml(displayCompany.taxId)}` : ''}`}</span>
            </span>
            ${guest
              ? `<button class="pd-company__profile" type="button" data-open-login-inline>Σύνδεση / Εγγραφή${icon('arrow-right')}</button>`
              : `<button class="pd-company__profile" type="button" data-company-from-project="${company.id}">Προβολή εταιρικού προφίλ${icon('arrow-up-right')}</button>`}
          </div>
          <div class="pd-specs">
            <div class="pd-spec">
              <span class="pd-spec__icon">${icon('euro')}</span>
              <div><small>Ενδεικτικό budget</small><strong>${budgetLabel(project.budgetMin, project.budgetMax)}</strong></div>
            </div>
            <div class="pd-spec">
              <span class="pd-spec__icon">${icon('calendar')}</span>
              <div><small>Επιθυμητή παράδοση</small><strong title="${formatDate(project.deliveryDate)}">${weeksLabel(project.deliveryWeeks)}</strong></div>
            </div>
            <div class="pd-spec">
              <span class="pd-spec__icon">${icon('map-pin')}</span>
              <div><small>Περιοχή έργου</small><strong>${escapeHtml(project.location)}</strong></div>
            </div>
            <div class="pd-spec${project.eco ? ' pd-spec--eco' : ''}">
              <span class="pd-spec__icon">${icon('leaf')}</span>
              <div><small>Eco-Verified</small><strong>${project.eco ? 'Απαιτείται πιστοποίηση' : 'Δεν απαιτείται'}</strong></div>
            </div>
          </div>
          ${photos.length ? `
            <div class="pd-gallery" aria-label="Φωτογραφίες αγγελίας">
              ${photos.map((photo, index) => `
                <a class="pd-gallery__item${index === 0 ? ' is-main' : ''}" href="${escapeHtml(photo.url)}" target="_blank" rel="noopener" aria-label="Άνοιγμα φωτογραφίας ${index + 1}">
                  <img src="${escapeHtml(photo.url)}" alt="" loading="lazy">
                </a>`).join('')}
            </div>` : ''}
        </header>

        <div class="pd-body">
          <div class="pd-main">
            <section class="pd-section">
              <h3><span>01</span>Σύνοψη έργου</h3>
              <p>${escapeHtml(project.summary)}</p>
            </section>

            ${project.details && project.details !== project.summary ? `
              <section class="pd-section">
                <h3><span>02</span>Αναλυτική περιγραφή</h3>
                <p>${escapeHtml(project.details).replaceAll('\n', '<br>')}</p>
              </section>` : ''}

            ${project.requirements?.length ? `
              <section class="pd-section">
                <h3><span>03</span>Τεχνικές απαιτήσεις</h3>
                <ul class="pd-list">${project.requirements.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
              </section>` : ''}

            ${materials.length ? `
              <section class="pd-section">
                <h3><span>04</span>Υλικά &amp; πρότυπα</h3>
                <div class="pd-material-chips">${materials.map((material) => `<span class="pd-material-chip">${icon('layers')}${escapeHtml(material)}</span>`).join('')}</div>
              </section>` : ''}

            ${guest && project.attachmentCount ? `
              <section class="pd-section">
                <h3><span>05</span>Συνημμένα αρχεία (${project.attachmentCount})</h3>
                <button class="btn btn--ghost btn--sm" type="button" data-open-login-inline>${icon('lock')}Σύνδεση για λήψη</button>
              </section>` : ''}
            ${!guest && files.length ? `
              <section class="pd-section">
                <h3><span>05</span>Συνημμένα αρχεία</h3>
                <div class="pd-files">
                  ${files.map((file) => `
                    <div class="pd-file">
                      <span class="pd-file__icon">${icon('file')}</span>
                      <span class="pd-file__body">
                        <span class="pd-file__name">${escapeHtml(file.name)}</span>
                        <span class="pd-file__meta">${escapeHtml(file.size || 'Αρχείο')} · ${file.url ? 'Διαθέσιμο για λήψη' : 'Ενδεικτικό αρχείο'}</span>
                      </span>
                      ${file.url ? `
                        <a class="pd-file__download" href="${escapeHtml(file.url)}" data-download-attachment="${file.id}" download>
                          ${icon('arrow-down')}<span>Λήψη</span>
                        </a>` : `
                        <button class="pd-file__download" type="button" data-demo-attachment="${escapeHtml(file.name)}">
                          ${icon('arrow-down')}<span>Λήψη</span>
                        </button>`}
                    </div>`).join('')}
                </div>
              </section>` : ''}

            <div class="pd-note">${icon('lock')}<span>${isRemote
              ? (guest
                ? 'Τα στοιχεία της επιχείρησης και η λήψη αρχείων είναι διαθέσιμα μόνο σε συνδεδεμένα μέλη. Συνδεθείτε ή εγγραφείτε για πλήρη πρόσβαση.'
                : 'Η λήψη των αρχείων είναι διαθέσιμη σε όλα τα μέλη με ενεργό λογαριασμό.')
              : 'Η αγγελία είναι ενδεικτική. Τα αρχεία και οι προσφορές ενεργοποιούνται σε αγγελίες που δημοσιεύουν μέλη.'}</span></div>
          </div>

          <aside class="pd-side">
            <div class="bid-card">
              <div class="bid-card__head">
                <span class="micro-label">B2B Προσφορά</span>
                <span class="bid-deadline">${icon('clock')}${escapeHtml(deadlineLabel(project.bidsDeadline))}</span>
              </div>
              <h3>${bidHeading}</h3>
              <p>${bidIntro}</p>

              <div class="bid-card__social">
                ${faces ? `<div class="bid-faces" aria-hidden="true">${faces}</div>` : ''}
                <span data-bid-social><strong data-offers-count>${project.offers}</strong> ${offersText}</span>
              </div>

              ${bidPanel}
            </div>
            <p class="bid-safe">${icon('shield-check')}Κάθε προσφορά διασταυρώνεται με επαληθευμένο εταιρικό προφίλ. Δεν υπάρχουν μεσάζοντες.</p>
          </aside>
        </div>
      </div>`;
  }

  function openProjectDialog(projectId) {
    const project = state.projects.find((item) => item.id === projectId);
    if (!project) return;
    const company = getCompany(project.companyId);
    projectDialogContent.dataset.projectId = project.id;
    projectDialogContent.innerHTML = projectDialogMarkup(project, company);
    projectDialogContent.scrollTop = 0;
    openDialog(projectDialog);
    bindBidForm(project);
  }

  function bindBidForm(project) {
    const form = $('#bid-form', projectDialogContent);
    if (!form) return;
    const priceInput = $('#bid-price', form);
    const noteInput = $('#bid-note', form);
    const weeksInput = $('#bid-weeks', form);
    const certInput = $('#bid-cert', form);

    form.addEventListener('input', (event) => clearFieldError(event.target));
    form.addEventListener('change', (event) => clearFieldError(event.target));

    priceInput?.addEventListener('blur', () => {
      const amount = parseAmount(priceInput.value);
      if (amount) priceInput.value = formatAmount(amount);
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      let firstInvalid = null;
      const fail = (input, message) => {
        showFieldError(input, message);
        if (!firstInvalid) firstInvalid = input;
      };

      const price = parseAmount(priceInput?.value);
      const weeks = Number(weeksInput?.value) || 0;
      const note = noteInput?.value.trim() || '';

      if (!price || price < 100) fail(priceInput, 'Συμπληρώστε έγκυρη τιμή προσφοράς (τουλάχιστον 100 €).');
      if (!weeks) fail(weeksInput, 'Επιλέξτε χρόνο παράδοσης.');
      if (note.length < 20) fail(noteInput, 'Περιγράψτε την προσφορά σας με τουλάχιστον 20 χαρακτήρες.');
      if (project.eco && certInput && !certInput.checked) fail(certInput, 'Επιβεβαιώστε τη συμμόρφωση με τις Eco-Verified προδιαγραφές.');

      if (firstInvalid) {
        firstInvalid.focus({ preventScroll: false });
        return;
      }

      const existing = state.bids.get(project.id);
      const submitButton = form.querySelector('button[type="submit"]');
      setButtonBusy(submitButton, true, existing ? 'Ενημέρωση…' : 'Υποβολή…');
      try {
        const payload = await apiRequest(`/api/projects/${project.dbId}/offers`, {
          method: 'POST',
          body: {
            price,
            weeks,
            note,
            cert: Boolean(certInput?.checked),
          },
        });
        const reference = payload?.offer?.id || existing?.ref || offerReference();
        state.bids.set(project.id, {
          price,
          weeks,
          note,
          cert: Boolean(certInput?.checked),
          ref: reference,
          submittedAt: Date.now(),
        });
        project.offers = Number(payload?.offers) || (existing ? project.offers : project.offers + 1);

        const formError = $('#bid-success', projectDialogContent);
        const priceTarget = $('[data-bid-success-price]', projectDialogContent);
        const weeksTarget = $('[data-bid-success-weeks]', projectDialogContent);
        const refTarget = $('[data-bid-success-ref]', projectDialogContent);
        if (priceTarget) priceTarget.textContent = euro(price);
        if (weeksTarget) weeksTarget.textContent = delayText(weeks);
        if (refTarget) refTarget.textContent = reference;
        if (formError) formError.hidden = false;
        form.hidden = true;
        const existingBanner = $('#bid-existing', projectDialogContent);
        if (existingBanner) existingBanner.hidden = true;
        const heading = $('.bid-card h3', projectDialogContent);
        if (heading) heading.textContent = 'Ενημέρωση προσφοράς';

        const count = $('[data-offers-count]', projectDialogContent);
        if (count) count.textContent = String(project.offers);
        const socialText = $('[data-bid-social]', projectDialogContent);
        if (socialText) {
          const word = project.offers === 1 ? 'εταιρεία έχει υποβάλει προσφορά' : 'εταιρείες έχουν υποβάλει προσφορά';
          socialText.innerHTML = `<strong data-offers-count>${project.offers}</strong> ${word}`;
        }

        renderProjects();
        await loadProfileOffers();
        showToast(payload?.message || (existing ? 'Η προσφορά σας ενημερώθηκε.' : 'Η προσφορά σας υποβλήθηκε με επιτυχία.'));
      } catch (error) {
        if (error.status === 401) {
          setAuthProfile(null);
          projectDialog.close();
          openLoginDialog({ pendingAction: null });
          showToast('Η συνεδρία έληξε. Συνδεθείτε ξανά για να υποβάλετε προσφορά.', 'error');
          return;
        }
        const fieldMap = { price: priceInput, weeks: weeksInput, note: noteInput, cert: certInput };
        if (error.field && fieldMap[error.field]) {
          showFieldError(fieldMap[error.field], error.message);
          fieldMap[error.field].focus();
        } else {
          showToast(error.message, 'error');
        }
      } finally {
        setButtonBusy(submitButton, false);
      }
    });
  }

  projectDialogContent.addEventListener('click', (event) => {
    const companyButton = event.target.closest('[data-company-from-project]');
    if (companyButton) {
      projectDialog.close();
      openCompanyDialog(companyButton.dataset.companyFromProject);
      return;
    }

    const download = event.target.closest('[data-download-attachment]');
    if (download) {
      if (!state.profile) {
        event.preventDefault();
        projectDialog.close();
        openLoginDialog({ pendingAction: null });
        showToast('Συνδεθείτε για να κατεβάσετε τα αρχεία της αγγελίας.', 'error');
      }
      return;
    }

    const demoAttachment = event.target.closest('[data-demo-attachment]');
    if (demoAttachment) {
      showToast('Η αγγελία είναι ενδεικτική. Τα αρχεία είναι διαθέσιμα σε αγγελίες που δημοσιεύουν μέλη.', 'error');
      return;
    }

    const loginInline = event.target.closest('[data-open-login-inline]');
    if (loginInline) {
      projectDialog.close();
      openLoginDialog({ pendingAction: { projectId: projectDialogContent.dataset.projectId } });
      return;
    }

    if (event.target.closest('[data-open-profile-inline]')) {
      projectDialog.close();
      setProfileTab('projects');
      openProfileDialog().then(() => {
        if (profileDialog.open) profileActivity.scrollIntoView({ block: 'start' });
      });
      return;
    }

    if (event.target.closest('[data-open-post-inline]')) {
      projectDialog.close();
      setTimeout(() => openPostDialog(), 80);
    }
  });

  /* ---------- Company profile dialog ---------- */

  function companyDialogMarkup(company) {
    const own = company.id === `profile-${state.profile.id}`;
    const certifications = company.certifications?.length ? company.certifications : ['Επαληθευμένο email'];
    const samples = company.samples?.length
      ? company.samples.map((sample) => `
          <div class="cd-sample">
            <span class="cd-sample__body">
              <span class="cd-sample__title">${escapeHtml(sample.title)}</span>
              <span class="cd-sample__meta">${escapeHtml(sample.meta)}</span>
            </span>
            <time>${escapeHtml(sample.year)}</time>
          </div>`).join('')
      : '<p>Το εταιρικό χαρτοφυλάκιο είναι διαθέσιμο κατόπιν επικοινωνίας.</p>';

    return `
      <div class="cd">
        <header class="cd-head">
          <div class="cd-head__top">
            ${avatarMarkup(company.monogram, company.photoUrl)}
            <div class="cd-head__body">
              <span class="cd-head__field">${escapeHtml(company.field)}</span>
              <h2 id="company-dialog-title">${escapeHtml(company.name)}</h2>
              <div class="cd-meta">
                <span class="verified-inline">${icon('shield-check')}Επαληθευμένη επιχείρηση · Email επαληθευμένο</span>
                ${company.city ? `<span class="cd-meta__item">${icon('map-pin')}${escapeHtml(company.city)}</span>` : ''}
                ${company.eco ? `<span class="tag-eco">${icon('leaf')}Eco-Verified</span>` : ''}
              </div>
            </div>
          </div>
          <p class="cd-desc">${escapeHtml(company.description)}</p>
          <div class="cd-stats">
            <div class="cd-stat"><strong>${companyProjectCount(company.id)}</strong><span>δημοσιευμένα έργα</span></div>
            <div class="cd-stat"><strong>${escapeHtml(company.repeatRate || '—')}</strong><span>επαναλαμβανόμενοι συνεργάτες</span></div>
            <div class="cd-stat"><strong>${escapeHtml(company.response || '—')}</strong><span>μέσος χρόνος απόκρισης</span></div>
          </div>
        </header>
        <div class="cd-body">
          <div class="cd-main">
            <section class="cd-section">
              <h3>Εξειδίκευση &amp; δραστηριότητες</h3>
              <p>${escapeHtml(company.sector)}. Η εταιρεία δραστηριοποιείται αποκλειστικά σε επαγγελματικά έργα και συνεργάζεται με επαληθευμένες επιχειρήσεις μέσω του δικτύου.</p>
              <div class="cd-tags">${company.tags.map((tag) => `<span class="cd-tag">${escapeHtml(tag)}</span>`).join('')}</div>
            </section>
            <section class="cd-section">
              <h3>Ενδεικτικά έργα</h3>
              <div class="cd-samples">${samples}</div>
            </section>
            <section class="cd-section">
              <h3>Πιστοποιήσεις &amp; συμμόρφωση</h3>
              <div class="cd-certs">
                ${certifications.map((cert) => `<span class="cd-cert">${icon('check-circle')}${escapeHtml(cert)}</span>`).join('')}
              </div>
            </section>
          </div>
          <aside class="cd-side">
            ${own ? '' : `<div class="cd-contact">
              <span class="cd-contact__icon">${icon('send')}</span>
              <h4>Ξεκινήστε μια B2B συνεργασία.</h4>
              <p>Στείλτε ιδιωτικό μήνυμα απευθείας στην επιχείρηση.</p>
              <button class="btn btn--primary" type="button" data-company-contact>Αποστολή μηνύματος${icon('arrow-right')}</button>
              <button class="text-button" type="button" data-close-dialog>Επιστροφή</button>
            </div>`}
            <div class="cd-info">
              ${company.city ? `<div class="cd-info__row">${icon('map-pin')}<span><strong>Έδρα</strong>${escapeHtml(company.city)}, Ελλάδα</span></div>` : ''}
              <div class="cd-info__row">${icon('shield-check')}<span><strong>Email</strong>Επαληθευμένο</span></div>
              ${company.taxId ? `<div class="cd-info__row">${icon('file')}<span><strong>ΑΦΜ</strong>${escapeHtml(company.taxId)}</span></div>` : ''}
              <div class="cd-info__row">${icon('calendar')}<span><strong>Μέλος από</strong>${company.since}</span></div>
              <div class="cd-info__row">${icon('clock')}<span><strong>Χρόνος απόκρισης</strong>${escapeHtml(company.response)}</span></div>
            </div>
          </aside>
        </div>
      </div>`;
  }

  function openCompanyDialog(companyId, offerCompany = null) {
    if (isGuest()) {
      openLoginDialog({ pendingAction: null, reason: 'company' });
      showToast('Συνδεθείτε ή εγγραφείτε για να δείτε τα στοιχεία της επιχείρησης.', 'error');
      return;
    }
    // A bidder may have no listings, so their profile need not be in the directory.
    const company = offerCompany ? {
      ...demoCompany, ...offerCompany, id: companyId, monogram: offerCompany.initials,
      field: offerCompany.sector, taxId: offerCompany.vatDisplay,
    } : companies.find((item) => item.id === companyId);
    if (!company) return;
    companyDialogContent.innerHTML = companyDialogMarkup(company);
    const contact = $('[data-company-contact]', companyDialogContent);
    contact?.addEventListener('click', () => {
      companyDialog.close();
      openChat({ ...company, profileId: Number(companyId.slice('profile-'.length)) });
    });
    companyDialogContent.scrollTop = 0;
    openDialog(companyDialog);
  }

  /* ---------- Private company conversations ---------- */

  let inbox = [];
  let inboxTimer;
  let inboxVersion = 0;
  let activeChat = null;
  const chatTime = new Intl.DateTimeFormat('el-GR', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });

  function renderInbox() {
    const unread = inbox.reduce((total, chat) => total + chat.unread, 0);
    $('#profile-chats-count').textContent = String(inbox.length);
    $('#inbox-unread').textContent = String(unread);
    $('#inbox-unread').hidden = !unread;
    $('#inbox-tab').classList.toggle('has-unread', Boolean(unread));
    chatList.innerHTML = inbox.length ? inbox.map((chat) => `
      <button type="button" class="chat-row${chat.unread ? ' is-unread' : ''}" data-chat-peer="${Number(chat.profileId)}">
        ${avatarMarkup(chat.initials, chat.photoUrl, 'monogram monogram--sm')}
        <span class="chat-row__body">
          <strong>${escapeHtml(chat.name)}</strong>
          <span>${chat.mine ? 'Εσείς: ' : ''}${escapeHtml(chat.preview)}</span>
        </span>
        <span class="chat-row__meta">
          <time>${chatTime.format(new Date(chat.updatedAt))}</time>
          ${chat.unread ? `<span class="chat-unread" aria-label="${Number(chat.unread)} αδιάβαστα">${Number(chat.unread)}</span>` : ''}
        </span>
      </button>`).join('') : `
      <div class="pa-empty-state">
        <span class="pa-empty-state__icon">${icon('mail')}</span>
        <p>Δεν έχετε ακόμη συνομιλίες. Στείλτε μήνυμα από μια προσφορά ή ένα εταιρικό προφίλ.</p>
      </div>`;
  }

  function chatRequestFailed(error) {
    if (error.status !== 401) return false;
    setAuthProfile(null);
    showToast('Η συνεδρία έληξε. Συνδεθείτε ξανά για τα μηνύματά σας.', 'error');
    return true;
  }

  async function refreshInbox() {
    clearTimeout(inboxTimer);
    if (!state.profile || !profileDialog.open || chatDialog.open || document.hidden) return;
    const version = ++inboxVersion;
    if (!chatList.childElementCount) chatList.textContent = 'Φόρτωση συνομιλιών…';
    try {
      const payload = await apiRequest('/api/chats');
      if (version !== inboxVersion) return;
      if (!chatList.childElementCount || JSON.stringify(inbox) !== JSON.stringify(payload.chats)) {
        inbox = payload.chats;
        renderInbox();
      }
      $('#inbox-retry').hidden = true;
      setFormError($('#inbox-error'), '');
    } catch (error) {
      if (version !== inboxVersion || chatRequestFailed(error)) return;
      if (!chatList.childElementCount) chatList.textContent = '';
      setFormError($('#inbox-error'), error.message);
      $('#inbox-retry').hidden = false;
    } finally {
      if (version === inboxVersion && profileDialog.open && !chatDialog.open && !document.hidden) {
        inboxTimer = setTimeout(refreshInbox, 15000);
      }
    }
  }

  async function showInbox() {
    if (chatDialog.open) chatDialog.close();
    if (!profileDialog.open) await openProfileDialog();
    if (!profileDialog.open) return;
    setProfileTab('chats');
    $('#inbox-tab').focus({ preventScroll: true });
    profileActivity.scrollIntoView({ block: 'start' });
  }

  $('#inbox-retry').addEventListener('click', refreshInbox);
  chatList.addEventListener('click', (event) => {
    const row = event.target.closest('[data-chat-peer]');
    if (row) openChat(inbox.find((chat) => chat.profileId === Number(row.dataset.chatPeer)));
  });
  $('[data-show-inbox]', chatDialog).addEventListener('click', showInbox);

  function clearChats() {
    ++inboxVersion;
    clearTimeout(inboxTimer);
    if (chatDialog.open) chatDialog.close();
    resetThread();
    inbox = [];
    renderInbox();
    chatList.replaceChildren();
    setFormError($('#inbox-error'), '');
    $('#inbox-retry').hidden = true;
  }

  function resetThread() {
    clearTimeout(activeChat?.timer);
    activeChat = null;
    chatMessages.replaceChildren();
    chatStatus.textContent = '';
    chatOlder.hidden = true;
    chatText.value = '';
    chatText.disabled = false;
    chatSend.disabled = true;
    $('#chat-name').textContent = '';
    $('#chat-avatar').replaceChildren();
    setFormError(chatError, '');
  }

  function openChat(peer) {
    if (!state.profile || !peer?.profileId || Number(peer.profileId) === Number(state.profile.id)) return;
    clearTimeout(inboxTimer);
    resetThread();
    activeChat = { path: `/api/chats/${Number(peer.profileId)}`, cursor: 0, oldest: 0, ids: new Set() };
    $('#chat-name').textContent = peer.name;
    setAvatar($('#chat-avatar'), peer.initials || peer.monogram, peer.photoUrl);
    chatStatus.textContent = 'Φόρτωση μηνυμάτων…';
    openDialog(chatDialog);
    loadThread();
    chatText.focus({ preventScroll: true });
  }

  function addMessages(thread, messages, older = false) {
    const distance = chatHistory.scrollHeight - chatHistory.scrollTop;
    const follow = distance <= chatHistory.clientHeight + 60 || !thread.ids.size;
    const fragment = document.createDocumentFragment();
    for (const message of messages) {
      if (thread.ids.has(message.id)) continue;
      thread.ids.add(message.id);
      const bubble = document.createElement('div');
      bubble.className = `chat-bubble${message.mine ? ' is-mine' : ''}`;
      const text = document.createElement('p');
      text.textContent = message.text;
      const time = document.createElement('time');
      time.dateTime = message.createdAt;
      time.textContent = chatTime.format(new Date(message.createdAt));
      bubble.append(text, time);
      fragment.append(bubble);
    }
    if (older) chatMessages.prepend(fragment);
    else chatMessages.append(fragment);
    chatStatus.textContent = thread.ids.size ? '' : 'Στείλτε το πρώτο μήνυμα για να ξεκινήσετε τη συνομιλία.';
    if (older) chatHistory.scrollTop = chatHistory.scrollHeight - distance;
    else if (follow) chatHistory.scrollTop = chatHistory.scrollHeight;
  }

  async function loadThread(older = false) {
    const thread = activeChat;
    if (!thread || thread.loading || !chatDialog.open || document.hidden) return;
    clearTimeout(thread.timer);
    thread.loading = true;
    chatOlder.disabled = true;
    const forward = !older && thread.cursor > 0;
    const query = older ? `?before=${thread.oldest}` : forward ? `?after=${thread.cursor}` : '';
    let delay = 5000;
    try {
      const { messages, hasMore } = await apiRequest(thread.path + query);
      if (thread !== activeChat || !chatDialog.open) return;
      if (!forward) thread.oldest = messages[0]?.id || thread.oldest;
      if (!older && messages.length) thread.cursor = messages[messages.length - 1].id;
      addMessages(thread, messages, older);
      if (!forward) {
        const previousHeight = chatHistory.scrollHeight;
        chatOlder.hidden = !hasMore;
        chatHistory.scrollTop += chatHistory.scrollHeight - previousHeight;
      }
      if (forward && hasMore) delay = 0;
      if (messages.some((message) => message.unread)) thread.readThrough = thread.cursor;
      if (thread.readThrough && !document.hidden) {
        await apiRequest(`${thread.path}/read`, { method: 'POST', body: { through: thread.readThrough } });
        thread.readThrough = 0;
      }
      if (thread === activeChat && !thread.sendError) setFormError(chatError, '');
    } catch (error) {
      if (thread !== activeChat || chatRequestFailed(error)) return;
      setFormError(chatError, error.message);
      chatStatus.textContent = 'Η σύνδεση θα επαναληφθεί αυτόματα.';
      delay = 10000;
    } finally {
      thread.loading = false;
      if (thread === activeChat && chatDialog.open) {
        chatOlder.disabled = false;
        if (!document.hidden) thread.timer = setTimeout(() => loadThread(), thread.refresh ? 0 : delay);
        thread.refresh = false;
      }
    }
  }

  chatOlder.addEventListener('click', () => loadThread(true));
  chatDialog.addEventListener('close', () => {
    if (chatDialog.open) return;
    resetThread();
    refreshInbox();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (chatDialog.open) loadThread();
    else if (profileDialog.open) refreshInbox();
  });
  chatText.addEventListener('input', () => {
    chatSend.disabled = !chatText.value.trim();
  });
  chatText.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!chatSend.disabled) $('#chat-form').requestSubmit();
    }
  });
  $('#chat-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const thread = activeChat;
    const text = chatText.value.trim();
    if (!thread || !text || chatSend.disabled) return;
    chatText.disabled = chatSend.disabled = true;
    setFormError(chatError, '');
    try {
      await apiRequest(thread.path, { method: 'POST', body: { text } });
      if (activeChat !== thread) return;
      thread.sendError = false;
      chatText.value = '';
      chatHistory.scrollTop = chatHistory.scrollHeight;
      // Read from the previous cursor to include any reply that crossed the send.
      if (thread.loading) thread.refresh = true;
      else loadThread();
    } catch (error) {
      if (activeChat !== thread || chatRequestFailed(error)) return;
      thread.sendError = true;
      setFormError(chatError, error.message);
    } finally {
      if (activeChat === thread) {
        chatText.disabled = false;
        chatSend.disabled = !chatText.value.trim();
        chatText.focus({ preventScroll: true });
      }
    }
  });

  /* ---------- Post a project ---------- */

  const postForm = $('#post-form');
  const postSuccess = $('#post-success');
  const postSuccessRef = $('#post-success-ref');
  const postSuccessSummary = $('#post-success-summary');
  const postSuccessView = $('#post-success-view');
  const postSuccessNew = $('#post-success-new');
  const postFileInput = $('#post-files');
  const postDropzone = $('#post-dropzone');
  const postFileList = $('#post-file-list');
  const postPhotoInput = $('#post-photos');
  const postPhotoGrid = $('#post-photo-grid');
  const postPhotoCount = $('#post-photo-count');
  const postPhotoError = $('#post-photo-error');
  const postDescription = $('#post-description');
  const postDescCount = $('#post-desc-count');
  const postBudgetMin = $('#post-budget-min');
  const postBudgetMax = $('#post-budget-max');
  const postDeadline = $('#post-deadline');
  const postTitle = $('#post-title');
  const postCategory = $('#post-category');
  const postLocation = $('#post-location');
  const postConsent = $('#post-consent');
  const allowedExtensions = ['pdf', 'dwg', 'dxf', 'step', 'stp', 'iges', 'igs', '3dm', 'zip', 'jpg', 'jpeg', 'png'];
  const maxFileSize = 15 * 1024 * 1024;
  const maxFiles = 8;
  const maxPostPhotos = 6;

  const toInputDate = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  postDeadline.min = toInputDate(new Date());

  function renderPostFiles() {
    postFileList.innerHTML = state.postFiles.map((file, index) => `
      <div class="file-row">
        ${icon('file')}
        <span class="file-row__name">${escapeHtml(file.name)}</span>
        <span class="file-row__size">${formatFileSize(file.size)}</span>
        <button class="file-row__remove" type="button" data-remove-file="${index}" aria-label="Αφαίρεση ${escapeHtml(file.name)}">
          ${icon('trash')}
        </button>
      </div>`).join('');
  }

  function renderPostPhotos() {
    if (!postPhotoGrid) return;
    postPhotoGrid.innerHTML = state.postPhotos.map((photo, index) => `
      <figure class="post-photo">
        <img src="${photo.dataUrl}" alt="">
        <button class="post-photo__remove" type="button" data-remove-post-photo="${index}" aria-label="Αφαίρεση φωτογραφίας">
          ${icon('trash')}
        </button>
      </figure>`).join('');
    postPhotoGrid.classList.toggle('is-empty', !state.postPhotos.length);
    if (postPhotoCount) postPhotoCount.textContent = `${state.postPhotos.length} / ${maxPostPhotos}`;
    if (postPhotoError) postPhotoError.textContent = '';
  }

  async function prepareProjectPhoto(file) {
    if (!file) return '';
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      throw new Error('Επιλέξτε φωτογραφίες JPG, PNG ή WebP.');
    }
    if (file.size > 8 * 1024 * 1024) {
      throw new Error('Κάθε φωτογραφία μπορεί να είναι έως 8 MB.');
    }
    const source = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Η ανάγνωση της φωτογραφίας απέτυχε.'));
      reader.readAsDataURL(file);
    });
    const image = await loadImageElement(source);
    const maxSide = 1600;
    const ratio = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * ratio));
    const height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  async function addPostPhotos(fileList) {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    if (postPhotoError) postPhotoError.textContent = '';
    let added = 0;
    for (const file of incoming) {
      if (state.postPhotos.length >= maxPostPhotos) {
        showToast(`Μπορείτε να προσθέσετε έως ${maxPostPhotos} φωτογραφίες.`, 'error');
        break;
      }
      try {
        const dataUrl = await prepareProjectPhoto(file);
        if (!dataUrl) continue;
        state.postPhotos.push({ name: file.name, dataUrl });
        added += 1;
      } catch (error) {
        showToast(error.message, 'error');
        if (postPhotoError) postPhotoError.textContent = error.message;
      }
    }
    renderPostPhotos();
    if (added) showToast(added === 1 ? 'Η φωτογραφία προστέθηκε στην αγγελία.' : `Προστέθηκαν ${added} φωτογραφίες στην αγγελία.`);
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : '');
      };
      reader.onerror = () => reject(new Error('Η ανάγνωση του αρχείου απέτυχε.'));
      reader.readAsDataURL(file);
    });
  }

  async function uploadProjectAttachmentLegacy(projectId, file, contentType) {
    const data = await readFileAsBase64(file);
    const result = await apiRequest(`/api/projects/${projectId}/attachments`, {
      method: 'POST',
      body: { name: file.name, contentType, data },
    });
    if (!result?.attachment) throw new Error('Το αρχείο δεν καταχωρήθηκε.');
    return {
      ...result.attachment,
      size: result.attachment.size || formatFileSize(result.attachment.bytes),
    };
  }

  async function uploadProjectAttachment(projectId, file) {
    const contentType = file.type || 'application/octet-stream';
    let signPayload;
    try {
      signPayload = await apiRequest(`/api/projects/${projectId}/attachments/sign`, {
        method: 'POST',
        body: { name: file.name, contentType, bytes: file.size },
      });
    } catch (error) {
      if (error.status === 404 || error.status === 405) {
        return uploadProjectAttachmentLegacy(projectId, file, contentType);
      }
      throw error;
    }
    const upload = signPayload?.upload;
    if (!upload?.url || !upload?.path) {
      throw new Error('Δεν ήταν δυνατή η προετοιμασία της μεταφόρτωσης.');
    }
    const uploadResponse = await fetch(upload.url, {
      method: 'PUT',
      headers: { 'Content-Type': upload.contentType || contentType },
      body: file,
    });
    if (!uploadResponse.ok) {
      try { console.warn('Attachment upload failed:', uploadResponse.status, await uploadResponse.text()); } catch (cause) { /* ignore */ }
      throw new Error('Η μεταφόρτωση του αρχείου απέτυχε.');
    }
    const result = await apiRequest(`/api/projects/${projectId}/attachments/finalize`, {
      method: 'POST',
      body: { name: file.name, contentType, bytes: file.size, path: upload.path },
    });
    if (!result?.attachment) throw new Error('Το αρχείο δεν καταχωρήθηκε.');
    return {
      ...result.attachment,
      size: result.attachment.size || formatFileSize(result.attachment.bytes),
    };
  }

  function addPostFiles(fileList) {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    let added = 0;

    for (const file of incoming) {
      const extension = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : '';
      if (!allowedExtensions.includes(extension)) {
        showToast(`Ο τύπος αρχείου «${file.name}» δεν υποστηρίζεται.`, 'error');
        continue;
      }
      if (file.size > maxFileSize) {
        showToast(`Το αρχείο «${file.name}» ξεπερνά τα 15 MB.`, 'error');
        continue;
      }
      if (state.postFiles.some((item) => item.name === file.name && item.size === file.size)) continue;
      if (state.postFiles.length >= maxFiles) {
        showToast(`Μπορείτε να επισυνάψετε έως ${maxFiles} αρχεία.`, 'error');
        break;
      }
      state.postFiles.push({ name: file.name, size: file.size, type: file.type, file });
      added += 1;
    }

    renderPostFiles();
    if (added) showToast(added === 1 ? 'Το αρχείο προστέθηκε στην αγγελία.' : `Προστέθηκαν ${added} αρχεία στην αγγελία.`);
  }

  function resetPostComposer() {
    postForm.reset();
    state.postFiles = [];
    state.postPhotos = [];
    renderPostFiles();
    renderPostPhotos();
    if (postPhotoInput) postPhotoInput.value = '';
    postDescCount.textContent = '0 / 1.200';
    $$('.field', postForm).forEach((field) => {
      field.classList.remove('has-error');
      const error = $('.field__error', field);
      if (error) error.textContent = '';
    });
    $$('[aria-invalid]', postForm).forEach((input) => input.removeAttribute('aria-invalid'));
  }

  function showPostComposer() {
    postSuccess.hidden = true;
    postForm.hidden = false;
  }

  function openPostDialog() {
    if (!postSuccess.hidden) {
      showPostComposer();
      resetPostComposer();
    }
    openDialog(postDialog);
  }

  postDescription.addEventListener('input', () => {
    postDescCount.textContent = `${postDescription.value.length} / 1.200`;
  });

  [postBudgetMin, postBudgetMax].forEach((input) => {
    input.addEventListener('input', () => {
      const cleaned = input.value.replace(/[^\d]/g, '');
      if (input.value !== cleaned) input.value = cleaned;
    });
    input.addEventListener('blur', () => {
      const amount = parseAmount(input.value);
      input.value = amount ? formatAmount(amount) : '';
    });
  });

  postFileInput.addEventListener('change', () => {
    addPostFiles(postFileInput.files);
    postFileInput.value = '';
  });

  postPhotoInput.addEventListener('change', () => {
    addPostPhotos(postPhotoInput.files);
    postPhotoInput.value = '';
  });

  postPhotoGrid.addEventListener('click', (event) => {
    const remove = event.target.closest('[data-remove-post-photo]');
    if (!remove) return;
    state.postPhotos.splice(Number(remove.dataset.removePostPhoto), 1);
    renderPostPhotos();
  });

  postDropzone.addEventListener('click', () => postFileInput.click());
  postDropzone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      postFileInput.click();
    }
  });
  ['dragenter', 'dragover'].forEach((eventName) => {
    postDropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      event.stopPropagation();
      postDropzone.classList.add('is-dragover');
    });
  });
  ['dragleave', 'dragend'].forEach((eventName) => {
    postDropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      postDropzone.classList.remove('is-dragover');
    });
  });
  postDropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    event.stopPropagation();
    postDropzone.classList.remove('is-dragover');
    addPostFiles(event.dataTransfer?.files);
  });
  postFileList.addEventListener('click', (event) => {
    const remove = event.target.closest('[data-remove-file]');
    if (!remove) return;
    state.postFiles.splice(Number(remove.dataset.removeFile), 1);
    renderPostFiles();
  });

  postForm.addEventListener('input', (event) => clearFieldError(event.target));
  postForm.addEventListener('change', (event) => clearFieldError(event.target));

  postForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    if (!state.profile) {
      postDialog.close();
      openLoginDialog({ pendingAction: 'post' });
      showToast('Συνδεθείτε για να δημοσιεύσετε έργο.', 'error');
      return;
    }

    let firstInvalid = null;
    const fail = (input, message) => {
      showFieldError(input, message);
      if (!firstInvalid) firstInvalid = input;
    };

    const title = postTitle.value.trim();
    const description = postDescription.value.trim();
    const minBudget = parseAmount(postBudgetMin.value);
    const maxBudget = parseAmount(postBudgetMax.value);
    const deadline = postDeadline.value ? new Date(`${postDeadline.value}T23:59:59`) : null;

    if (title.length < 8) fail(postTitle, 'Ο τίτλος πρέπει να έχει τουλάχιστον 8 χαρακτήρες.');
    if (!postCategory.value) fail(postCategory, 'Επιλέξτε κατηγορία έργου.');
    if (!postLocation.value) fail(postLocation, 'Επιλέξτε περιοχή έργου.');
    if (description.length < 60) fail(postDescription, 'Περιγράψτε το έργο με τουλάχιστον 60 χαρακτήρες.');
    if (!minBudget || !maxBudget) {
      fail(postBudgetMin, 'Συμπληρώστε ελάχιστο και μέγιστο ενδεικτικό budget.');
    } else if (maxBudget < minBudget) {
      fail(postBudgetMax, 'Το μέγιστο budget πρέπει να είναι μεγαλύτερο από το ελάχιστο.');
    }
    if (!deadline || Number.isNaN(deadline.getTime())) {
      fail(postDeadline, 'Επιλέξτε προθεσμία παράδοσης.');
    } else if (deadline.getTime() < Date.now()) {
      fail(postDeadline, 'Η προθεσμία παράδοσης πρέπει να είναι στο μέλλον.');
    }
    if (!postConsent.checked) fail(postConsent, 'Επιβεβαιώστε την αποδοχή των όρων για να δημοσιεύσετε.');

    if (firstInvalid) {
      firstInvalid.focus({ preventScroll: false });
      return;
    }

    const materials = $('#post-materials').value.trim();
    const pendingPhotos = state.postPhotos.slice();
    const pendingFiles = state.postFiles.slice();
    const submitButton = postForm.querySelector('button[type="submit"]');
    setButtonBusy(submitButton, true, 'Δημοσίευση…');

    try {
      const payload = await apiRequest('/api/projects', {
        method: 'POST',
        body: {
          title,
          category: postCategory.value,
          location: postLocation.value,
          description,
          materials,
          budgetMin: minBudget,
          budgetMax: maxBudget,
          deadline: postDeadline.value,
          eco: $('#post-eco').checked,
        },
      });

      const newProject = hydrateRemoteProject(payload.project);
      if (!newProject) throw new Error('Η αγγελία δεν επιστράφηκε από τον server.');

      let uploadFailures = 0;
      if (pendingPhotos.length || pendingFiles.length) {
        setButtonBusy(submitButton, true, 'Μεταφόρτωση αρχείων…');
      }
      for (const photo of pendingPhotos) {
        try {
          const result = await apiRequest(`/api/projects/${newProject.dbId}/photos`, {
            method: 'POST',
            body: { dataUrl: photo.dataUrl },
          });
          if (result?.photo) newProject.photos.push(result.photo);
        } catch (error) {
          uploadFailures += 1;
        }
      }
      for (const file of pendingFiles) {
        try {
          const attachment = await uploadProjectAttachment(newProject.dbId, file.file);
          newProject.attachments.push(attachment);
        } catch (error) {
          uploadFailures += 1;
        }
      }
      if (uploadFailures) {
        showToast(`Το έργο δημοσιεύθηκε, αλλά ${uploadFailures} αρχεία δεν μεταφορτώθηκαν.`, 'error');
      }

      state.projects.unshift(newProject);
      state.sort = 'newest';
      sortProjects.value = 'newest';
      resetFilters();

      const categoryLabel = CATEGORIES[newProject.category]?.label || '';
      postSuccessRef.textContent = newProject.id;
      postSuccessSummary.innerHTML = `
        <div><small>Κατηγορία</small><strong>${escapeHtml(categoryLabel)}</strong></div>
        <div><small>Budget</small><strong>${budgetLabel(newProject.budgetMin, newProject.budgetMax)}</strong></div>
        <div><small>Παράδοση</small><strong>${weeksLabel(newProject.deliveryWeeks)}</strong></div>
        <div><small>Περιοχή</small><strong>${escapeHtml(newProject.location)}</strong></div>`;
      postSuccessView.dataset.projectId = newProject.id;
      postForm.hidden = true;
      postSuccess.hidden = false;
      postDialog.querySelector('.dialog__shell')?.scrollTo({ top: 0 });
      resetPostComposer();
      if (state.profile) {
        await loadProfileOffers();
        renderProfileDashboard(state.profile);
      }
      showToast('Το έργο σας δημοσιεύθηκε και είναι πλέον ενεργό.');
    } catch (error) {
      if (error.status === 401) {
        setAuthProfile(null);
        postDialog.close();
        openLoginDialog({ pendingAction: 'post' });
        showToast('Η συνεδρία έληξε. Συνδεθείτε ξανά για να δημοσιεύσετε.', 'error');
      } else if (error.field) {
        const fieldMap = {
          title: postTitle,
          category: postCategory,
          location: postLocation,
          description: postDescription,
          materials: $('#post-materials'),
          budget: postBudgetMin,
          deadline: postDeadline,
        };
        const input = fieldMap[error.field];
        if (input) {
          showFieldError(input, error.message);
          input.focus();
        } else {
          showToast(error.message, 'error');
        }
      } else {
        showToast(error.message, 'error');
      }
    } finally {
      setButtonBusy(submitButton, false);
    }
  });

  postSuccessView.addEventListener('click', () => {
    const id = postSuccessView.dataset.projectId;
    postDialog.close();
    setTimeout(() => {
      state.highlightId = id;
      renderProjects();
      openProjectDialog(id);
    }, 80);
  });

  postSuccessNew.addEventListener('click', () => {
    showPostComposer();
    resetPostComposer();
    $('#post-title', postForm)?.focus({ preventScroll: true });
  });

  /* ---------- Company login ---------- */

  const loginForm = $('#login-form');
  const loginSuccess = $('#login-success');
  const loginEmail = $('#login-email');
  const loginPassword = $('#login-password');
  const loginSubmit = $('#login-submit');
  const loginError = $('#login-error');
  const loginGateNote = $('#login-gate-note');
  const loginSuccessCompany = $('#login-success-company');

  function openLoginDialog(options = {}) {
    if (Object.prototype.hasOwnProperty.call(options, 'pendingAction')) {
      state.pendingAction = options.pendingAction;
    }
    loginForm.hidden = false;
    loginSuccess.hidden = true;
    const reason = options.reason || (state.pendingAction?.projectId ? 'company' : state.pendingAction);
    if (loginGateNote) {
      loginGateNote.hidden = !reason;
      if (reason === 'company') {
        loginGateNote.innerHTML = `${icon('lock', 'icon icon--sm')}<span>Συνδεθείτε ή εγγραφείτε για να δείτε τα στοιχεία της επιχείρησης και να επικοινωνήσετε.</span>`;
      } else if (reason === 'post') {
        loginGateNote.innerHTML = `${icon('lock', 'icon icon--sm')}<span>Για να δημοσιεύσετε έργο χρειάζεται ενεργός εταιρικός λογαριασμός.</span>`;
      } else {
        loginGateNote.textContent = '';
      }
    }
    loginPassword.value = '';
    clearFormErrors(loginForm);
    setFormError(loginError, '');
    openDialog(loginDialog);
  }

  loginForm.addEventListener('input', (event) => {
    clearFieldError(event.target);
    setFormError(loginError, '');
  });

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    let firstInvalid = null;
    if (!isValidEmail(loginEmail.value)) {
      showFieldError(loginEmail, 'Συμπληρώστε έγκυρο εταιρικό email.');
      firstInvalid = firstInvalid || loginEmail;
    }
    if (!loginPassword.value.trim()) {
      showFieldError(loginPassword, 'Συμπληρώστε τον κωδικό πρόσβασης.');
      firstInvalid = firstInvalid || loginPassword;
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    setFormError(loginError, '');
    setButtonBusy(loginSubmit, true, 'Σύνδεση…');
    try {
      const payload = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { email: loginEmail.value.trim(), password: loginPassword.value },
      });
      setAuthProfile(payload.profile);
      await loadRemoteProjects();
      loginSuccessCompany.textContent = payload.profile.companyName;
      loginForm.hidden = true;
      loginSuccess.hidden = false;
      loginPassword.value = '';
      showToast(`Καλώς ήρθατε, ${payload.profile.companyName}.`);
    } catch (error) {
      if (error.code === 'EMAIL_NOT_VERIFIED') {
        const pendingAction = state.pendingAction;
        loginDialog.close();
        openVerifyDialog({ email: error.payload?.email || loginEmail.value.trim(), pendingAction });
        showToast('Επιβεβαιώστε πρώτα το email σας.', 'error');
      } else if (error.field === 'email') {
        showFieldError(loginEmail, error.message);
        loginEmail.focus();
      } else if (error.field === 'password') {
        showFieldError(loginPassword, error.message);
        loginPassword.focus();
      } else {
        setFormError(loginError, error.message);
      }
    } finally {
      setButtonBusy(loginSubmit, false);
    }
  });

  $('#login-continue').addEventListener('click', () => {
    loginDialog.close();
    const action = state.pendingAction;
    state.pendingAction = null;
    if (action === 'post' && state.profile) {
      setTimeout(() => openPostDialog(), 80);
    } else if (action?.projectId && state.profile) {
      openProjectDialog(action.projectId);
    }
  });

  /* ---------- Company registration ---------- */

  const registerForm = $('#register-form');
  const registerVat = $('#reg-vat');
  const registerSubmit = $('#register-submit');
  const registerError = $('#register-error');
  const registerPassword = $('#reg-password');
  const registerPasswordConfirm = $('#reg-password-confirm');

  function openRegisterDialog() {
    registerVat.value = registerVat.value.replace(/\D/g, '');
    clearFormErrors(registerForm);
    setFormError(registerError, '');
    openDialog(registerDialog);
  }

  registerVat.addEventListener('input', () => {
    registerVat.value = registerVat.value.replace(/\D/g, '').slice(0, 9);
  });
  registerForm.addEventListener('input', (event) => {
    clearFieldError(event.target);
    setFormError(registerError, '');
  });
  registerForm.addEventListener('change', (event) => clearFieldError(event.target));

  registerForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const company = $('#reg-company');
    const sector = $('#reg-sector');
    const email = $('#reg-email');
    const phone = $('#reg-phone');
    const contact = $('#reg-contact');
    const consent = $('#reg-consent');
    let firstInvalid = null;

    if (company.value.trim().length < 3) {
      showFieldError(company, 'Συμπληρώστε την πλήρη επωνυμία της εταιρείας.');
      firstInvalid = firstInvalid || company;
    }
    const vat = registerVat.value.replace(/\D/g, '').slice(0, 9);
    if (vat && !/^\d{9}$/.test(vat)) {
      showFieldError(registerVat, 'Το ΑΦΜ, αν δηλωθεί, πρέπει να έχει 9 ψηφία.');
      firstInvalid = firstInvalid || registerVat;
    }
    if (!sector.value) {
      showFieldError(sector, 'Επιλέξτε κατηγορία δραστηριότητας.');
      firstInvalid = firstInvalid || sector;
    }
    if (!isValidEmail(email.value)) {
      showFieldError(email, 'Συμπληρώστε έγκυρο εταιρικό email.');
      firstInvalid = firstInvalid || email;
    }
    if (phone.value.replace(/\D/g, '').length < 10) {
      showFieldError(phone, 'Συμπληρώστε έγκυρο τηλέφωνο επικοινωνίας.');
      firstInvalid = firstInvalid || phone;
    }
    if (contact.value.trim().length < 3) {
      showFieldError(contact, 'Συμπληρώστε τον υπεύθυνο επικοινωνίας.');
      firstInvalid = firstInvalid || contact;
    }
    if (registerPassword.value.length < 8) {
      showFieldError(registerPassword, 'Ο κωδικός πρόσβασης πρέπει να έχει τουλάχιστον 8 χαρακτήρες.');
      firstInvalid = firstInvalid || registerPassword;
    }
    if (registerPasswordConfirm.value !== registerPassword.value) {
      showFieldError(registerPasswordConfirm, 'Οι κωδικοί πρόσβασης δεν ταιριάζουν.');
      firstInvalid = firstInvalid || registerPasswordConfirm;
    }
    if (!consent.checked) {
      showFieldError(consent, 'Επιβεβαιώστε την εκπροσώπηση της εταιρείας και τους όρους χρήσης.');
      firstInvalid = firstInvalid || consent;
    }

    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    setFormError(registerError, '');
    setButtonBusy(registerSubmit, true, 'Δημιουργία…');
    try {
      const payload = await apiRequest('/api/auth/register', {
        method: 'POST',
        body: {
          companyName: company.value.trim(),
          vat,
          sector: sector.value,
          email: email.value.trim(),
          phone: phone.value.trim(),
          contactName: contact.value.trim(),
          password: registerPassword.value,
        },
      });

      const pendingAction = state.pendingAction;
      registerForm.reset();
      clearFormErrors(registerForm);
      registerDialog.close();
      openVerifyDialog({
        email: payload.email || email.value.trim(),
        devCode: payload.demoCode || '',
        pendingAction,
        emailSent: payload.emailSent,
      });
      showToast(payload.message || 'Ο λογαριασμός δημιουργήθηκε. Ελέγξτε το email σας.');
    } catch (error) {
      if (error.field) {
        const fieldMap = {
          companyName: company,
          vat: registerVat,
          sector,
          email,
          phone,
          contactName: contact,
          password: registerPassword,
        };
        const input = fieldMap[error.field];
        if (input) {
          showFieldError(input, error.message);
          input.focus();
        } else {
          setFormError(registerError, error.message);
        }
      } else {
        setFormError(registerError, error.message);
      }
    } finally {
      setButtonBusy(registerSubmit, false);
    }
  });

  /* ---------- Email verification ---------- */

  const verifyDialog = $('#verify-dialog');
  const verifyForm = $('#verify-form');
  const verifyEmailDisplay = $('#verify-email-display');
  const verifyCode = $('#verify-code');
  const verifySubmit = $('#verify-submit');
  const verifyError = $('#verify-error');
  const verifyResend = $('#verify-resend');
  const verifyBack = $('#verify-back');
  const verifyChangeEmail = $('#verify-change-email');
  const verifyDevNote = $('#verify-dev-note');
  const verifyDevCode = $('#verify-dev-code');

  function setVerifyDevCode(code) {
    state.verificationDevCode = code || '';
    if (verifyDevCode) verifyDevCode.textContent = code || '—';
    if (verifyDevNote) verifyDevNote.hidden = !code;
  }

  function openVerifyDialog(options = {}) {
    const email = String(options.email || state.verificationEmail || '').trim();
    state.verificationEmail = email;
    state.verificationAction = options.pendingAction ?? state.pendingAction;
    setVerifyDevCode(options.devCode || '');
    verifyEmailDisplay.textContent = email || '—';
    verifyCode.value = '';
    clearFormErrors(verifyForm);
    setFormError(verifyError, '');
    if (loginDialog.open) loginDialog.close();
    if (registerDialog.open) registerDialog.close();
    openDialog(verifyDialog);
    setTimeout(() => verifyCode.focus({ preventScroll: true }), 120);
  }

  verifyCode.addEventListener('input', () => {
    verifyCode.value = verifyCode.value.replace(/\D/g, '').slice(0, 6);
    clearFieldError(verifyCode);
    setFormError(verifyError, '');
  });

  verifyForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = state.verificationEmail;
    if (!isValidEmail(email)) {
      setFormError(verifyError, 'Δεν βρέθηκε email για επαλήθευση. Επιστρέψτε στην είσοδο.');
      return;
    }
    if (!/^\d{6}$/.test(verifyCode.value.trim())) {
      showFieldError(verifyCode, 'Συμπληρώστε τον 6ψήφιο κωδικό από το email σας.');
      verifyCode.focus();
      return;
    }

    clearFieldError(verifyCode);
    setFormError(verifyError, '');
    setButtonBusy(verifySubmit, true, 'Επαλήθευση…');
    try {
      const payload = await apiRequest('/api/auth/verify-email', {
        method: 'POST',
        body: { email, code: verifyCode.value.trim() },
      });
      const action = state.verificationAction;
      state.verificationAction = null;
      state.pendingAction = null;
      verifyDialog.close();
      if (payload.profile) {
        setAuthProfile(payload.profile);
        await loadRemoteProjects();
        showToast(payload.message || 'Το email επαληθεύτηκε. Συνδεθήκατε.');
        setTimeout(() => {
          if (action === 'post') openPostDialog();
          else if (action?.projectId) openProjectDialog(action.projectId);
          else openProfileDialog();
        }, 100);
      } else {
        loginEmail.value = email;
        openLoginDialog({ pendingAction: action });
        showToast(payload.message || 'Το email είναι ήδη επαληθευμένο. Συνδεθείτε.');
      }
    } catch (error) {
      if (error.field === 'code') {
        showFieldError(verifyCode, error.message);
        verifyCode.focus();
      } else {
        setFormError(verifyError, error.message);
      }
    } finally {
      setButtonBusy(verifySubmit, false);
    }
  });

  verifyResend.addEventListener('click', async () => {
    const email = state.verificationEmail;
    if (!isValidEmail(email)) {
      setFormError(verifyError, 'Δεν βρέθηκε email για επαλήθευση.');
      return;
    }
    setFormError(verifyError, '');
    setButtonBusy(verifyResend, true, 'Αποστολή…');
    try {
      const payload = await apiRequest('/api/auth/resend-verification', {
        method: 'POST',
        body: { email },
      });
      if (payload.demoCode) setVerifyDevCode(payload.demoCode);
      showToast(payload.message || 'Στάλθηκε νέος κωδικός επαλήθευσης.');
      verifyCode.focus();
    } catch (error) {
      setFormError(verifyError, error.message);
    } finally {
      setButtonBusy(verifyResend, false);
    }
  });

  verifyBack.addEventListener('click', () => {
    const email = state.verificationEmail;
    verifyDialog.close();
    loginEmail.value = email;
    openLoginDialog({ pendingAction: state.verificationAction });
    setTimeout(() => loginPassword.focus({ preventScroll: true }), 120);
  });

  verifyChangeEmail.addEventListener('click', () => {
    const email = state.verificationEmail;
    verifyDialog.close();
    openRegisterDialog();
    const emailInput = $('#reg-email');
    if (emailInput) emailInput.value = email;
  });

  /* ---------- Legal content ---------- */

  const LEGAL_CONTENT = {
    verification: {
      title: 'Πολιτική Επαλήθευσης',
      html: `
        <p>Το <strong>BiToBi</strong> είναι δίκτυο επιχειρήσεων με επαληθευμένο email. Κάθε λογαριασμός αντιστοιχεί σε επαγγελματική δραστηριότητα και ενεργοποιείται μόνο αφού επιβεβαιωθεί η διεύθυνση email του κατόχου.</p>
        <h3>Τι ελέγχουμε</h3>
        <ul>
          <li>Ο 6ψήφιος κωδικός που αποστέλλεται στο δηλωμένο email.</li>
          <li>Επωνυμία, κατηγορία δραστηριότητας και στοιχεία επικοινωνίας.</li>
          <li>Προαιρετικά ΑΦΜ και ΓΕΜΗ, όταν δηλώνονται από την επιχείρηση.</li>
          <li>Συνέπεια των στοιχείων με το είδος των έργων που δημοσιεύει ή αναλαμβάνει.</li>
        </ul>
        <h3>Διαδικασία</h3>
        <p>Η εγγραφή ολοκληρώνεται άμεσα με την επαλήθευση του email. Το ΑΦΜ δεν είναι υποχρεωτικό. Οι εταιρείες με ελλιπή ή παραπλανητικά στοιχεία μπορούν να τεθούν σε έλεγχο ή να ανασταλεί η πρόσβασή τους.</p>
        <h3>Ανάκληση πρόσβασης</h3>
        <p>Η πρόσβαση ανακαλείται εφόσον διαπιστωθεί πλαστοπροσωπία, ψευδή στοιχεία, καταχρηστική συμπεριφορά ή σοβαρές παραβιάσεις των όρων χρήσης. Καταγγελίες εξετάζονται εμπιστευτικά.</p>
        <div class="legal-note">Για ερωτήματα σχετικά με την επαλήθευση, επικοινωνήστε στο compliance@bitobi.gr.</div>`,
    },
    quality: {
      title: 'Κριτήρια Ποιότητας',
      html: `
        <p>Η ποιότητα των έργων και των προσφορών αποτελεί βασική προϋπόθεση συμμετοχής στο δίκτυο. Τα ακόλουθα κριτήρια ισχύουν για εταιρείες που δημοσιεύουν και για εταιρείες που υποβάλλουν προσφορές.</p>
        <h3>Αγγελίες έργων</h3>
        <ul>
          <li>Σαφής περιγραφή αντικειμένου, ποσοτήτων και τεχνικών προδιαγραφών.</li>
          <li>Ρεαλιστικό ενδεικτικό budget και προθεσμίες.</li>
          <li>Ακριβής περιοχή εκτέλεσης και διαθέσιμα συνημμένα.</li>
        </ul>
        <h3>Επαγγελματικές προσφορές</h3>
        <ul>
          <li>Αναλυτική τιμή χωρίς ΦΠΑ και χρόνος παράδοσης.</li>
          <li>Τεκμηρίωση εμπειρίας και, όπου απαιτείται, πιστοποιήσεων υλικών.</li>
          <li>Αποφυγή παραπλανητικών ή μη εκτελέσιμων προτάσεων.</li>
        </ul>
        <h3>Λογοδοσία</h3>
        <p>Οι εταιρείες που ολοκληρώνουν έργα μπορούν να αξιολογούν τον συνεργάτη τους. Επαναλαμβανόμενες αρνητικές αξιολογήσεις ή επιβεβαιωμένα περιστατικά μη συμμόρφωσης μπορούν να οδηγήσουν σε αναστολή συμμετοχής.</p>`,
    },
    terms: {
      title: 'Όροι Χρήσης',
      html: `
        <p>Η πλατφόρμα <strong>BiToBi</strong> παρέχει υπηρεσίες διασύνδεσης επιχειρήσεων. Η χρήση της προϋποθέτει την αποδοχή των παρόντων όρων και την επιτυχή επαλήθευση της εταιρείας.</p>
        <h3>Επιλεξιμότητα</h3>
        <p>Η υπηρεσία απευθύνεται αποκλειστικά σε νομικές οντότητες και επαγγελματίες που ενεργούν στο πλαίσιο της επιχειρηματικής τους δραστηριότητας. Δεν επιτρέπεται η εγγραφή καταναλωτών ή η χρήση προσωπικών λογαριασμών.</p>
        <h3>Ευθύνη περιεχομένου</h3>
        <p>Κάθε εταιρεία είναι υπεύθυνη για την ακρίβεια των στοιχείων, αγγελιών και προσφορών που δημοσιεύει. Η πλατφόρμα δεν αποτελεί συμβαλλόμενο μέρος στη σύμβαση μεταξύ των εταιρειών και δεν εγγυάται την εκτέλεση ή την πληρωμή έργου.</p>
        <h3>Αποδεκτή χρήση</h3>
        <ul>
          <li>Απαγορεύεται η δημοσίευση ψευδών ή παραπλανητικών έργων.</li>
          <li>Απαγορεύεται η μαζική εξαγωγή ή πώληση στοιχείων επικοινωνίας.</li>
          <li>Απαγορεύεται η ανάρτηση παράνομου, προσβλητικού ή μη σχετικού περιεχομένου.</li>
        </ul>
        <h3>Χρεώσεις</h3>
        <p>Η εγγραφή και η υποβολή βασικών προσφορών είναι δωρεάν. Τυχόν μελλοντικές προαιρετικές υπηρεσίες θα τιμολογούνται μόνο μετά από ρητή ενημέρωση και αποδοχή.</p>
        <h3>Εφαρμοστέο δίκαιο</h3>
        <p>Οι όροι διέπονται από το ελληνικό δίκαιο. Αρμόδια δικαστήρια ορίζονται τα δικαστήρια της Θεσσαλονίκης, εκτός εάν ο νόμος ορίζει διαφορετικά.</p>`,
    },
    privacy: {
      title: 'Πολιτική Απορρήτου',
      html: `
        <p>Σεβόμαστε την εμπιστευτικότητα των εταιρικών δεδομένων και επεξεργαζόμαστε μόνο όσα είναι απαραίτητα για τη λειτουργία της B2B πλατφόρμας.</p>
        <h3>Δεδομένα που συλλέγουμε</h3>
        <ul>
          <li>Εταιρικά στοιχεία: επωνυμία, δραστηριότητα, διεύθυνση και προαιρετικά ΑΦΜ/ΓΕΜΗ.</li>
          <li>Στοιχεία εκπροσώπου: ονοματεπώνυμο, εταιρικό email και τηλέφωνο.</li>
          <li>Φωτογραφία προφίλ, εφόσον την ανεβάσετε, και περιεχόμενο αγγελιών, προσφορών ή τεχνικών αρχείων.</li>
          <li>Ιδιωτικά μηνύματα, συμμετέχουσες επιχειρήσεις και χρόνοι αποστολής και ανάγνωσης. Το ιστορικό κάθε συνομιλίας είναι διαθέσιμο μόνο στους δύο συμμετέχοντες.</li>
          <li>Τεχνικά δεδομένα ασφαλείας και αρχεία καταγραφής πρόσβασης.</li>
        </ul>
        <h3>Σκοπός και νομική βάση</h3>
        <p>Η επεξεργασία πραγματοποιείται για την εκτέλεση της σύμβασης παροχής της πλατφόρμας, τη συμμόρφωση με νομικές υποχρεώσεις και το έννομο συμφέρον ασφάλειας του δικτύου. Δεν χρησιμοποιούμε εταιρικά δεδομένα για διαφημιστικό προφίλ χωρίς συγκατάθεση.</p>
        <h3>Αποδέκτες</h3>
        <p>Οι αγγελίες και οι φωτογραφίες τους είναι δημόσιες. Μόνο συνδεδεμένα μέλη βλέπουν το εταιρικό προφίλ του δημοσιευτή και μπορούν να κατεβάσουν συνημμένα. Κάθε προσφορά είναι ορατή μόνο στην επιχείρηση που την υπέβαλε και σε εκείνη που τη λαμβάνει.</p>
        <h3>Διατήρηση</h3>
        <p>Τα δεδομένα διατηρούνται για όσο διάστημα είναι ενεργός ο λογαριασμός και για το χρονικό διάστημα που απαιτείται από φορολογικές ή άλλες νομικές υποχρεώσεις. Ανενεργοί λογαριασμοί διαγράφονται ή ανωνυμοποιούνται μετά την πάροδο της προβλεπόμενης περιόδου.</p>`,
    },
    gdpr: {
      title: 'GDPR — Δικαιώματα Υποκειμένων',
      html: `
        <p>Σύμφωνα με τον Κανονισμό (ΕΕ) 2016/679 (GDPR), οι εκπρόσωποι των συνεργαζόμενων εταιρειών έχουν τα ακόλουθα δικαιώματα.</p>
        <h3>Δικαίωμα πρόσβασης και διόρθωσης</h3>
        <p>Μπορείτε να ζητήσετε αντίγραφο των προσωπικών δεδομένων που τηρούνται για εσάς και τη διόρθωση ανακριβών στοιχείων.</p>
        <h3>Δικαίωμα διαγραφής και περιορισμού</h3>
        <p>Υπό τις προϋποθέσεις του κανονισμού, μπορείτε να ζητήσετε διαγραφή ή περιορισμό της επεξεργασίας. Νομικές υποχρεώσεις ενδέχεται να επιβάλλουν τη διατήρηση ορισμένων δεδομένων.</p>
        <h3>Δικαίωμα φορητότητας και εναντίωσης</h3>
        <p>Μπορείτε να λάβετε τα δεδομένα σε δομημένο μορφότυπο και να αντιταχθείτε σε επεξεργασία που βασίζεται σε έννομο συμφέρον.</p>
        <h3>Υπεύθυνος επεξεργασίας</h3>
        <p>BiToBi Μ.Ι.Κ.Ε., Αγίας Σοφίας 12, 546 25 Θεσσαλονίκη. Υπεύθυνος Προστασίας Δεδομένων: dpo@bitobi.gr.</p>
        <h3>Καταγγελία</h3>
        <p>Έχετε δικαίωμα καταγγελίας στην Αρχή Προστασίας Δεδομένων Προσωπικού Χαρακτήρα (ΑΠΔΠΧ), Λεωφόρος Κηφισίας 1-3, 115 23 Αθήνα.</p>`,
    },
    cookies: {
      title: 'Πολιτική Cookies',
      html: `
        <p>Η παρούσα επίδειξη της πλατφόρμας χρησιμοποιεί μόνο τεχνικά απαραίτητα cookies και τοπική αποθήκευση κατάστασης διεπαφής.</p>
        <h3>Απαραίτητα cookies</h3>
        <p>Υποστηρίζουν τη σύνδεση, την ασφάλεια φόρμας και τη διατήρηση προτιμήσεων διεπαφής. Χωρίς αυτά η πλατφόρμα δεν μπορεί να λειτουργήσει αξιόπιστα.</p>
        <h3>Αναλυτικά cookies</h3>
        <p>Σε πλήρη παραγωγική λειτουργία, προαιρετικά cookies μέτρησης επισκεψιμότητας θα ενεργοποιούνται μόνο μετά από ρητή συγκατάθεση και θα αφορούν συγκεντρωτικά στατιστικά, χωρίς εταιρικά δεδομένα.</p>
        <h3>Διαχείριση</h3>
        <p>Μπορείτε να διαγράψετε ή να αποκλείσετε cookies από τις ρυθμίσεις του browser. Ο αποκλεισμός απαραίτητων cookies επηρεάζει τη λειτουργία εισόδου και ασφάλειας.</p>
        <div class="legal-note">Ερωτήματα για cookies και δεδομένα: privacy@bitobi.gr</div>`,
    },
  };

  function openLegalDialog(key) {
    const content = LEGAL_CONTENT[key] || LEGAL_CONTENT.verification;
    $('#legal-dialog-title').textContent = content.title;
    $('#legal-dialog-content').innerHTML = content.html;
    openDialog(legalDialog);
    $('#legal-dialog-content').scrollTop = 0;
  }

  /* ---------- Navigation & page interactions ---------- */

  function closeMobileNav() {
    if (!mobileNav.classList.contains('is-open')) return;
    mobileNav.classList.remove('is-open');
    mobileNav.setAttribute('aria-hidden', 'true');
    mobileToggle.classList.remove('is-open');
    mobileToggle.setAttribute('aria-expanded', 'false');
    mobileToggle.setAttribute('aria-label', 'Άνοιγμα μενού');
    document.body.classList.remove('nav-open');
  }

  function toggleMobileNav() {
    const isOpen = mobileNav.classList.toggle('is-open');
    mobileNav.setAttribute('aria-hidden', String(!isOpen));
    mobileToggle.classList.toggle('is-open', isOpen);
    mobileToggle.setAttribute('aria-expanded', String(isOpen));
    mobileToggle.setAttribute('aria-label', isOpen ? 'Κλείσιμο μενού' : 'Άνοιγμα μενού');
    document.body.classList.toggle('nav-open', isOpen);
  }

  mobileToggle.addEventListener('click', toggleMobileNav);
  $$('[data-mobile-link]').forEach((link) => link.addEventListener('click', closeMobileNav));

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMobileNav();
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth > 1100) closeMobileNav();
  });
  window.addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', (event) => {
    if (!event.target.closest('#post-dropzone')) event.preventDefault();
  });

  const siteHeader = $('#site-header');
  const navLinks = $$('.nav-link');
  const navSections = ['projects', 'companies', 'how']
    .map((id) => document.getElementById(id))
    .filter(Boolean);

  function updateHeaderState() {
    siteHeader.classList.toggle('is-scrolled', window.scrollY > 6);
    const marker = window.scrollY + window.innerHeight * 0.35;
    let current = 'projects';
    navSections.forEach((section) => {
      if (marker >= section.offsetTop) current = section.id;
    });
    navLinks.forEach((link) => {
      link.classList.toggle('is-active', link.dataset.nav === current);
    });
  }

  let headerTicking = false;
  window.addEventListener('scroll', () => {
    if (headerTicking) return;
    headerTicking = true;
    requestAnimationFrame(() => {
      updateHeaderState();
      headerTicking = false;
    });
  }, { passive: true });
  updateHeaderState();

  if ('IntersectionObserver' in window) {
    const revealObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        revealObserver.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -48px 0px', threshold: 0.08 });
    $$('.reveal').forEach((element) => revealObserver.observe(element));
  } else {
    $$('.reveal').forEach((element) => element.classList.add('is-visible'));
  }

  /* ---------- Global actions ---------- */

  document.addEventListener('click', async (event) => {
    const closeButton = event.target.closest('[data-close-dialog]');
    if (closeButton) {
      const dialog = closeButton.closest('dialog');
      if (dialog) dialog.close();
      return;
    }

    const legalTrigger = event.target.closest('[data-open-legal]');
    if (legalTrigger) {
      openLegalDialog(legalTrigger.dataset.openLegal);
      return;
    }

    const postTrigger = event.target.closest('[data-open-post]');
    if (postTrigger) {
      if (!state.authReady && authReadyPromise) {
        await authReadyPromise;
      }
      if (!state.profile) {
        openLoginDialog({ pendingAction: 'post' });
        showToast('Συνδεθείτε ή εγγραφείτε για να δημοσιεύσετε έργο.', 'error');
        return;
      }
      openPostDialog();
      return;
    }

    const profileTrigger = event.target.closest('[data-open-profile]');
    if (profileTrigger) {
      openProfileDialog();
      return;
    }

    const loginTrigger = event.target.closest('[data-open-login]');
    if (loginTrigger) {
      const fromRegister = registerDialog.open;
      if (registerDialog.open) registerDialog.close();
      openLoginDialog({
        pendingAction: fromRegister ? state.pendingAction : null,
        reason: loginTrigger.dataset.loginReason,
      });
      return;
    }

    const registerTrigger = event.target.closest('[data-open-register]');
    if (registerTrigger) {
      const fromLogin = loginDialog.open;
      if (loginDialog.open) loginDialog.close();
      if (!fromLogin) state.pendingAction = null;
      openRegisterDialog();
      return;
    }

    const forgotTrigger = event.target.closest('[data-forgot-password]');
    if (forgotTrigger) {
      const email = loginEmail.value.trim();
      if (!isValidEmail(email)) {
        showFieldError(loginEmail, 'Συμπληρώστε πρώτα το εταιρικό σας email.');
        loginEmail.focus();
        return;
      }
      showToast('Για επαναφορά πρόσβασης επικοινωνήστε με hello@bitobi.gr.');
    }
  });

  $('#current-year').textContent = String(new Date().getFullYear());

  authReadyPromise = bootstrapAuth();

  if (location.protocol === 'file:') {
    showToast('Η σύνδεση και η αποθήκευση απαιτούν πρόσβαση μέσω διακομιστή. Ανοίξτε τη διεύθυνση της εφαρμογής από το διαδίκτυο ή τον τοπικό server.', 'error');
  }

  syncScrollLock();
})();
