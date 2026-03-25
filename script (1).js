// =============================================
//  ClinData — script.js  v3
//  Sistema de Expediente Clínico Electrónico
//  NOM-004-SSA3-2012
// =============================================

// ===== PERMISOS POR ROL =====
const ROLE_PERMISSIONS = {
    medico: {
        canViewPatients: true,
        canRegisterPatients: true,
        canWriteMedicalNotes: true,
        canUseTriage: true,
        canViewQueue: true,
        canAddToQueue: false,
        canManageUsers: false,
        sidebarLabel: "Médico/a"
    },
    enfermero: {
        canViewPatients: true,
        canRegisterPatients: true,
        canWriteMedicalNotes: false,
        canUseTriage: true,
        canViewQueue: true,
        canAddToQueue: true,
        canManageUsers: false,
        sidebarLabel: "Enfermero/a"
    },
    admin: {
        canViewPatients: false,
        canRegisterPatients: false,
        canWriteMedicalNotes: false,
        canUseTriage: false,
        canViewQueue: false,
        canAddToQueue: false,
        canManageUsers: true,
        sidebarLabel: "Administrador"
    }
};

function can(permission) {
    if (!currentUser) return false;
    return ROLE_PERMISSIONS[currentUser.role]?.[permission] === true;
}

// ===== USUARIOS POR DEFECTO =====
const DEFAULT_USERS = [
    { id: 1, username: "dr.garcia",  password: "Medico#2026",     role: "medico",    displayName: "Dr. García" },
    { id: 2, username: "enf.lopez",  password: "Enfermero#2026",  role: "enfermero", displayName: "Enf. López" },
    { id: 3, username: "admin.sys",  password: "Admin#2026",      role: "admin",     displayName: "Administrador" }
];

// ===== ESTADO GLOBAL =====
let currentUser         = null;
let currentPatient      = null;
let currentConsultation = null;
let autoSaveTimer       = null;
let addToQueuePatientId = null;
let currentTab          = "historia";

// ===== DATOS PERSISTENTES =====
let patients      = JSON.parse(localStorage.getItem("cd_patients"))  || [];
let consultations = JSON.parse(localStorage.getItem("cd_consults"))  || [];
let triageQueue   = JSON.parse(localStorage.getItem("cd_triage"))    || [];
let consultQueue  = JSON.parse(localStorage.getItem("cd_cqueue"))    || [];
let systemUsers   = JSON.parse(localStorage.getItem("cd_users"))     || DEFAULT_USERS;

function savePatients()      { localStorage.setItem("cd_patients", JSON.stringify(patients)); }
function saveConsultations() { localStorage.setItem("cd_consults",  JSON.stringify(consultations)); }
function saveTriageQueue()   { localStorage.setItem("cd_triage",    JSON.stringify(triageQueue)); }
function saveConsultQueue()  { localStorage.setItem("cd_cqueue",    JSON.stringify(consultQueue)); }
function saveSystemUsers()   { localStorage.setItem("cd_users",     JSON.stringify(systemUsers)); }

// =============================================
//  AUTH
// =============================================
function handleLogin() {
    const u = document.getElementById("loginUser").value.trim();
    const p = document.getElementById("loginPass").value;
    const user = systemUsers.find(x => x.username === u && x.password === p);
    if (!user) {
        document.getElementById("loginError").classList.remove("hidden");
        document.getElementById("loginPass").value = "";
        return;
    }
    currentUser = user;
    sessionStorage.setItem("cd_session", JSON.stringify(user));
    bootApp();
}

function bootApp() {
    document.getElementById("loginScreen").classList.add("hidden");
    document.getElementById("appShell").classList.remove("hidden");
    document.getElementById("userDisplayName").textContent = currentUser.displayName;
    const labels = { medico: "Médico/a", enfermero: "Enfermero/a", admin: "Administrador" };
    document.getElementById("userRoleBadge").textContent = labels[currentUser.role] || currentUser.role;
    document.getElementById("userAvatar").textContent = currentUser.displayName.charAt(0).toUpperCase();
    renderSidebar();

    // Determinar la sección inicial según el rol
    const homeSection = currentUser.role === "admin"  ? "admin"
                      : currentUser.role === "medico" ? "consultQueue"
                      : "patients";

    // Navegar con hash (funciona en file:// y http://)
    navigate(homeSection);
}

function handleLogout() {
    sessionStorage.removeItem("cd_session");
    currentUser = null; currentPatient = null; currentConsultation = null;
    stopAutoSave();
    document.getElementById("appShell").classList.add("hidden");
    document.getElementById("loginScreen").classList.remove("hidden");
    document.getElementById("loginUser").value = "";
    document.getElementById("loginPass").value = "";
    document.getElementById("loginError").classList.add("hidden");
    // Limpiar el hash para que el historial no mantenga rutas autenticadas
    window.location.hash = "";
    document.title = "ClinData — Sistema de Expediente Clínico";
}

function togglePassword() {
    const i = document.getElementById("loginPass");
    i.type = i.type === "password" ? "text" : "password";
}

window.addEventListener("DOMContentLoaded", () => {
    const saved = sessionStorage.getItem("cd_session");
    if (saved) {
        currentUser = JSON.parse(saved);
        const fresh = systemUsers.find(u => u.id === currentUser.id);
        if (fresh) currentUser = fresh;
        bootApp();
    }
    document.getElementById("loginPass").addEventListener("keydown", e => { if (e.key === "Enter") handleLogin(); });
    document.getElementById("loginUser").addEventListener("keydown", e => { if (e.key === "Enter") document.getElementById("loginPass").focus(); });
    const s = document.getElementById("search");
    if (s) s.addEventListener("input", function() { searchPatients(this.value.toLowerCase()); });
});

// =============================================
//  LISTENER HASHCHANGE — Botón Atrás/Adelante
// =============================================
window.addEventListener("hashchange", () => {
    // Si el cambio de hash lo hizo navigate(), no hacer nada doble
    if (_navigating) return;

    // Si no hay sesión activa, volver al login
    if (!currentUser) {
        document.getElementById("appShell").classList.add("hidden");
        document.getElementById("loginScreen").classList.remove("hidden");
        window.location.hash = "";
        return;
    }

    const hash    = window.location.hash || "";
    const section = HASH_TO_SECTION[hash];

    if (!section) {
        // Hash desconocido → home del rol
        const homeSection = currentUser.role === "admin"  ? "admin"
                          : currentUser.role === "medico" ? "consultQueue"
                          : "patients";
        _activateSection(homeSection);
        return;
    }

    // Auto-guardar expediente si se estaba editando
    if (section !== "medicalRecord" && currentConsultation && can("canWriteMedicalNotes")) {
        collectRecordFieldsSafe();
    }

    document.title = ROUTE_TITLE[section] || "ClinData";
    _activateSection(section);
});

// =============================================
//  SIDEBAR DINÁMICA
// =============================================
function renderSidebar() {
    const nav = document.getElementById("sidebarNav");
    if (!nav) return;
    const items = [];
    if (can("canViewPatients")) {
        items.push({ id: "nav-patients", section: "patients", icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`, label: "Pacientes" });
    }
    if (can("canRegisterPatients")) {
        items.push({ id: "nav-newPatient", section: "newPatient", icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>`, label: "Nuevo Paciente" });
    }
    if (can("canViewQueue")) {
        items.push({ id: "nav-consultQueue", section: "consultQueue", icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`, label: "Fila de Consulta" });
    }
    if (can("canUseTriage")) {
        items.push({ id: "nav-triage", section: "triage", icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`, label: "Triage" });
        items.push({ id: "nav-triageList", section: "triageList", icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`, label: "Fila de Urgencias" });
    }
    if (can("canManageUsers")) {
        items.push({ id: "nav-admin", section: "admin", icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M4.93 4.93a10 10 0 0 0 0 14.14"/></svg>`, label: "Gestión de Usuarios" });
    }
    nav.innerHTML = items.map(item => `
        <button class="nav-item" onclick="navigate('${item.section}')" id="${item.id}" data-section="${item.section}">
            ${item.icon}
            ${item.label}
        </button>`).join("");
}

// =============================================
//  NAVEGACIÓN
// =============================================
// =============================================
//  ROUTER DE HASH — compatible con file:// y http://
//  Usa window.location.hash (#/patients, #/queue…)
//  para que el botón Atrás funcione sin servidor.
// =============================================

const HASH_MAP = {
    patients:            "#/patients",
    newPatient:          "#/patients/new",
    consultQueue:        "#/queue",
    consultationHistory: "#/patient/history",
    medicalRecord:       "#/patient/record",
    triage:              "#/triage",
    triageList:          "#/triage/queue",
    admin:               "#/admin",
};

const HASH_TO_SECTION = {
    "#/patients":        "patients",
    "#/patients/new":    "newPatient",
    "#/queue":           "consultQueue",
    "#/patient/history": "consultationHistory",
    "#/patient/record":  "medicalRecord",
    "#/triage":          "triage",
    "#/triage/queue":    "triageList",
    "#/admin":           "admin",
};

const ROUTE_TITLE = {
    patients:            "Pacientes · ClinData",
    newPatient:          "Nuevo Paciente · ClinData",
    consultQueue:        "Fila de Consulta · ClinData",
    consultationHistory: "Expediente · ClinData",
    medicalRecord:       "Consulta · ClinData",
    triage:              "Triage · ClinData",
    triageList:          "Fila de Urgencias · ClinData",
    admin:               "Administración · ClinData",
};

// navigate() — punto de entrada público.
// Cambia el hash y activa la sección. El cambio de hash
// dispara hashchange, pero lo ignoramos si viene de aquí
// usando la bandera _navigating.
let _navigating = false;

function navigate(section) {
    // Auto-guardar expediente al salir de esa vista
    if (section !== "medicalRecord" && currentConsultation && can("canWriteMedicalNotes")) {
        collectRecordFieldsSafe();
    }

    const hash  = HASH_MAP[section] || "#/patients";
    const title = ROUTE_TITLE[section] || "ClinData";

    _navigating = true;
    window.location.hash = hash;
    _navigating = false;

    document.title = title;
    _activateSection(section);
}

// _activateSection() — lógica visual pura, sin tocar el hash.
// La llaman navigate() y el listener hashchange.
function _activateSection(section) {
    const map = {
        patients:            "patientsSection",
        newPatient:          "newPatientSection",
        consultQueue:        "consultQueueSection",
        consultationHistory: "consultationHistorySection",
        medicalRecord:       "medicalRecordSection",
        triage:              "triageSection",
        triageList:          "triageListSection",
        admin:               "adminSection"
    };
    const navMap = {
        patients:            "nav-patients",
        newPatient:          "nav-newPatient",
        consultQueue:        "nav-consultQueue",
        consultationHistory: "nav-patients",
        medicalRecord:       "nav-patients",
        triage:              "nav-triage",
        triageList:          "nav-triageList",
        admin:               "nav-admin"
    };

    document.querySelectorAll(".section").forEach(s => s.classList.remove("active"));
    document.querySelectorAll(".nav-item").forEach(b => b.classList.remove("active"));
    stopAutoSave();

    const sectionEl = map[section] ? document.getElementById(map[section]) : null;
    if (sectionEl) sectionEl.classList.add("active");
    const navEl = navMap[section] ? document.getElementById(navMap[section]) : null;
    if (navEl) navEl.classList.add("active");

    window.scrollTo({ top: 0, behavior: "instant" });

    if (section === "patients")            renderPatients();
    if (section === "consultQueue")        renderConsultQueue();
    if (section === "consultationHistory") renderConsultationHistory();
    if (section === "triageList")          renderTriageList();
    if (section === "admin")               renderUserTable();
    if (section === "medicalRecord")       renderMedicalRecord();
    if (section === "triage" && typeof abrevInit === "function") abrevInit();
}

// Versión segura de collectRecordFields (no lanza si el DOM no está listo)
function collectRecordFieldsSafe() {
    try { collectRecordFields(); saveConsultations(); } catch(e) { /* silencioso */ }
}

// =============================================
//  TABS DE TIPO DE NOTA
// =============================================
function switchRecordTab(tabName, btn) {
    currentTab = tabName;
    document.querySelectorAll(".record-tab-content").forEach(t => t.classList.remove("active"));
    document.querySelectorAll(".record-tab").forEach(b => b.classList.remove("active"));
    const tabEl = document.getElementById("tab-" + tabName);
    if (tabEl) tabEl.classList.add("active");
    if (btn) btn.classList.add("active");
    // Store tab selection in consultation
    if (currentConsultation) {
        currentConsultation.tipoNota = tabName;
        saveConsultations();
    }
}

// =============================================
//  PACIENTES
// =============================================
function submitPatient() {
    const name   = document.getElementById("name").value.trim();
    const age    = document.getElementById("age").value;
    const sex    = document.getElementById("sex").value;
    const address = document.getElementById("address").value.trim();
    const phone  = document.getElementById("phone").value.trim();
    const dob    = document.getElementById("dob").value;
    const email  = document.getElementById("email")?.value.trim() || "";
    const occupation = document.getElementById("occupation")?.value.trim() || "";
    const emergencyContact = document.getElementById("emergencyContact")?.value.trim() || "";
    const ethnicGroup = document.getElementById("ethnicGroup")?.value.trim() || "";
    const allergies = document.getElementById("allergies").value.trim();
    const chronicConditions = document.getElementById("chronicConditions")?.value.trim() || "";
    const reason = document.getElementById("consultReason").value.trim();

    if (!name || !age || !sex || !address || !reason) {
        showToast("Completa los campos obligatorios (nombre, edad, sexo, domicilio, motivo).", "error"); return;
    }

    const patient = {
        id: Date.now(), name, age, sex, address, phone, dob, email, occupation,
        emergencyContact, ethnicGroup, allergies, chronicConditions,
        alerts: "", currentTreatment: "",
        createdAt: new Date().toISOString(), createdBy: currentUser?.username
    };
    patients.push(patient);
    savePatients();

    addPatientToQueue(patient.id, reason, true);
    showToast("Paciente registrado y agregado a la fila de consulta.", "success");

    ["name","age","sex","address","phone","dob","email","occupation","emergencyContact","ethnicGroup","allergies","chronicConditions","consultReason"].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = "";
    });
    navigate("consultQueue");
}

function renderPatients(customList = null) {
    const container = document.getElementById("patientList");
    if (!container) return;
    const list = customList !== null ? customList : patients;

    const ha = document.getElementById("patientsHeaderActions");
    if (ha) {
        ha.innerHTML = can("canRegisterPatients") ? `<button class="btn-primary" onclick="navigate('newPatient')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            Nuevo paciente</button>` : "";
    }

    if (list.length === 0) {
        container.innerHTML = `<div class="empty-state">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>
            <p>${customList !== null ? "No se encontraron resultados" : "No hay pacientes registrados"}</p>
            ${customList === null && can("canRegisterPatients") ? `<button class="btn-primary" onclick="navigate('newPatient')">Registrar primer paciente</button>` : ""}
        </div>`; return;
    }

    container.innerHTML = list.map(p => {
        const initials = p.name.split(" ").slice(0, 2).map(n => n[0]).join("").toUpperCase();
        const consults = consultations.filter(c => c.patientId === p.id).length;
        const last = consultations.filter(c => c.patientId === p.id).sort((a,b)=>new Date(b.date)-new Date(a.date))[0];
        const lastDate = last ? formatDate(last.date) : "Sin consultas";
        const addQueueBtn = can("canAddToQueue") ? `<button class="btn-add-queue" onclick="event.stopPropagation();openAddToQueueModal(${p.id})">+ Cola</button>` : "";
        return `<div class="patient-card" onclick="openPatientRecord(${p.id})">
            <div class="patient-avatar">${initials}</div>
            <div class="patient-info">
                <div class="patient-name">${p.name}</div>
                <div class="patient-meta"><span>${p.age} años</span><span class="dot">·</span><span>${p.sex}</span><span class="dot">·</span><span>${p.address}</span></div>
                ${p.allergies ? `<div class="patient-allergy-tag">⚠ ${p.allergies}</div>` : ""}
            </div>
            <div class="patient-stats">
                <div class="stat-item"><span class="stat-value">${consults}</span><span class="stat-label">consultas</span></div>
                <div class="stat-item"><span class="stat-value last-date">${lastDate}</span><span class="stat-label">última visita</span></div>
            </div>
            ${addQueueBtn}
            <div class="patient-arrow"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg></div>
        </div>`;
    }).join("");
}

function searchPatients(query) {
    if (!query) { renderPatients(); return; }
    renderPatients(patients.filter(p => p.name.toLowerCase().includes(query) || p.age.toString().includes(query) || p.sex.toLowerCase().includes(query)));
}

// =============================================
//  FILA DE CONSULTA
// =============================================
function addPatientToQueue(patientId, reason, isNew = false) {
    consultQueue.push({ id: Date.now(), patientId, reason, isNewPatient: isNew, addedAt: new Date().toISOString(), addedBy: currentUser?.displayName, status: "waiting" });
    saveConsultQueue();
}

function openAddToQueueModal(patientId) {
    const p = patients.find(x => x.id === patientId);
    if (!p) return;
    addToQueuePatientId = patientId;
    document.getElementById("queueModalPatientName").textContent = p.name;
    document.getElementById("queueModalReason").value = "";
    document.getElementById("addToQueueModal").classList.remove("hidden");
}

function confirmAddToQueue() {
    const reason = document.getElementById("queueModalReason").value.trim();
    if (!reason) { showToast("Ingresa el motivo de consulta.", "error"); return; }
    addPatientToQueue(addToQueuePatientId, reason, false);
    closeModal("addToQueueModal");
    showToast("Paciente agregado a la fila de consulta.", "success");
}

function renderConsultQueue() {
    const container = document.getElementById("consultQueue");
    if (!container) return;

    const actEl = document.getElementById("consultQueueActions");
    if (actEl && can("canAddToQueue")) {
        actEl.innerHTML = `<button class="btn-secondary" onclick="navigate('patients')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            Agregar paciente existente</button>`;
    }

    const waiting = consultQueue.filter(q => q.status === "waiting").sort((a,b)=>new Date(a.addedAt)-new Date(b.addedAt));

    if (waiting.length === 0) {
        container.innerHTML = `<div class="empty-state">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
            <p>No hay pacientes en la fila de consulta</p>
        </div>`; return;
    }

    container.innerHTML = waiting.map((q, idx) => {
        const p = patients.find(x => x.id === q.patientId) || { name: "Paciente", age: "—", sex: "—" };
        const initials = p.name.split(" ").slice(0,2).map(n=>n[0]).join("").toUpperCase();
        const isNew = q.isNewPatient ? `<span class="new-badge">Primera visita</span>` : `<span class="return-badge">Seguimiento</span>`;
        const attendBtn = can("canWriteMedicalNotes") ? `<button class="btn-attend" onclick="attendFromQueue(${q.id})">Atender</button>` : `<span class="waiting-tag">En espera</span>`;
        const dismissBtn = can("canAddToQueue") || can("canWriteMedicalNotes") ? `<button class="btn-dismiss" onclick="dismissFromConsultQueue(${q.id})">Retirar</button>` : "";
        return `<div class="consult-queue-card">
            <div class="queue-number">${idx + 1}</div>
            <div class="queue-patient-avatar">${initials}</div>
            <div class="queue-body">
                <div class="queue-name">${p.name}</div>
                <div class="queue-meta">${p.age} años · ${p.sex} · ${isNew}</div>
                <div class="queue-reason">${q.reason}</div>
            </div>
            <div class="queue-right">
                <div class="queue-time">${formatTime(q.addedAt)}</div>
                ${attendBtn}
                ${dismissBtn}
            </div>
        </div>`;
    }).join("");
}

function attendFromQueue(queueId) {
    const qEntry = consultQueue.find(q => q.id === queueId);
    if (!qEntry) return;
    const p = patients.find(x => x.id === qEntry.patientId);
    if (!p) return;

    currentPatient = p;

    const consult = {
        id: Date.now(), patientId: p.id,
        date: new Date().toISOString(),
        createdBy: currentUser?.displayName || "Sistema",
        queueReason: qEntry.reason,
        isNewPatient: qEntry.isNewPatient,
        tipoNota: "historia",
        // Campos NOM-004 — Historia Clínica
        ahf: "", apnp_otros: "",
        app_enfermedades: "", app_cirugias: "", app_traumatismos: "",
        app_alergias: "", app_transfusiones: "", app_medicamentos: "",
        padecimiento_inicio: "", padecimiento_sintomas: "",
        sis_cardiovascular: "", sis_respiratorio: "", sis_digestivo: "",
        sis_neurologico: "", sis_urinario: "", sis_musculoesqueletico: "",
        sis_piel: "", sis_endocrino: "", sis_genitoreproductivo: "", sis_psiquiatrico: "",
        // Signos vitales
        sv_tas: "", sv_tad: "", sv_fc: "", sv_fr: "", sv_temp: "",
        sv_spo2: "", sv_glucemia: "", sv_peso: "", sv_talla: "", sv_dolor: "", sv_habitus: "",
        // Exploración por segmentos
        exp_cabeza: "", exp_torax: "", exp_abdomen: "",
        exp_extremidades: "", exp_neurologico: "", exp_genitourinario: "", exp_otros: "",
        // Estudios
        estudios_previos: "", estudios_imagen: "", estudios_solicitados: "",
        // Diagnóstico y pronóstico
        diagnostico: "", diagnostico_secundario: "", pronostico_detalle: "",
        // Tratamiento
        tratamiento: "", indicaciones_reposo: "", indicaciones_dieta: "",
        indicaciones_cita: "", indicaciones_referencia: "",
        medicamentos: [],
        // Nota evolución
        evolucion_clinica: "", evol_ta: "", evol_fc: "", evol_fr: "",
        evol_temp: "", evol_spo2: "", evol_peso: "",
        evolucion_resultados: "", evolucion_diagnostico: "", evolucion_tratamiento: "",
        // Urgencias
        urg_tas: "", urg_tad: "", urg_fc: "", urg_fr: "", urg_temp: "",
        urg_spo2: "", urg_glucemia: "", urg_glasgow: "",
        urg_motivo: "", urg_exploracion: "", urg_estudios: "",
        urg_diagnostico: "", urg_tratamiento: "",
        // Comunes
        notaImportante: "", evolucion_nota: "",
        triageLevel: null, triageData: null,
        status: "active",
        attachments: []
    };
    consultations.push(consult);
    saveConsultations();
    currentConsultation = consult;

    qEntry.status = "attended";
    saveConsultQueue();

    navigate("medicalRecord");
    renderMedicalRecord();
}

function dismissFromConsultQueue(queueId) {
    const q = consultQueue.find(x => x.id === queueId);
    if (q) { q.status = "dismissed"; saveConsultQueue(); renderConsultQueue(); }
}

// =============================================
//  HISTORIAL DE CONSULTAS
// =============================================
function openPatientRecord(patientId) {
    currentPatient = patients.find(p => p.id === patientId);
    navigate("consultationHistory");
}

function renderConsultationHistory() {
    if (!currentPatient) return;

    document.getElementById("historyPatientName").textContent = currentPatient.name;
    document.getElementById("historyPatientInfo").textContent = `${currentPatient.age} años · ${currentPatient.sex}`;

    const ha = document.getElementById("historyHeaderActions");
    if (ha) {
        let btns = "";
        if (can("canWriteMedicalNotes")) {
            btns += `<button class="btn-primary" onclick="createNewConsultation()">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                Nueva consulta</button>`;
        }
        btns += `<button class="btn-secondary" onclick="openEditPatientModal()">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            Editar datos</button>`;
        ha.innerHTML = btns;
    }

    renderPatientFullCard();

    const patientConsults = consultations.filter(c => c.patientId === currentPatient.id);
    document.getElementById("consultCount").textContent = `${patientConsults.length} consulta${patientConsults.length !== 1 ? "s" : ""}`;
    const sorted = [...patientConsults].sort((a,b)=>new Date(b.date)-new Date(a.date));
    const container = document.getElementById("consultationList");

    if (sorted.length === 0) {
        container.innerHTML = `<div class="empty-state">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            <p>Este paciente aún no tiene consultas registradas</p>
            ${can("canWriteMedicalNotes") ? `<button class="btn-primary" onclick="createNewConsultation()">Registrar primera consulta</button>` : ""}
        </div>`; return;
    }

    const tipoLabels = { historia: "Historia Clínica", evolucion: "Nota de Evolución", urgencias: "Nota de Urgencias" };
    container.innerHTML = sorted.map((c, idx) => {
        const num = sorted.length - idx;
        const diagPreview = c.diagnostico ? c.diagnostico.substring(0,90)+(c.diagnostico.length>90?"...":"") : "Sin diagnóstico registrado";
        const tratPreview = c.tratamiento ? c.tratamiento.substring(0,70)+(c.tratamiento.length>70?"...":"") : "Sin tratamiento registrado";
        const triageBadge = c.triageLevel ? `<span class="triage-badge triage-${(c.triageData?.color||'azul')}">${c.triageLevel}</span>` : "";
        const isNew = c.isNewPatient ? `<span class="new-badge-sm">1ª visita</span>` : "";
        const statusBadge = c.status === "closed" ? `<span class="status-closed">Atendido</span>` : `<span class="status-active">Activo</span>`;
        const attachCount = (c.attachments||[]).length;
        const attachBadge = attachCount > 0 ? `<span class="attach-count-badge">📎 ${attachCount}</span>` : "";
        const tipoLabel = tipoLabels[c.tipoNota] || "Historia Clínica";
        const tipoBadge = `<span class="tipo-nota-badge">${tipoLabel}</span>`;
        return `<div class="consult-card" onclick="openConsultation(${c.id})">
            <div class="consult-card-left">
                <div class="consult-number">Consulta ${num}</div>
                <div class="consult-date">${formatDateFull(c.date)}</div>
                ${tipoBadge}${triageBadge}${isNew}${statusBadge}${attachBadge}
            </div>
            <div class="consult-card-body">
                <div class="consult-field"><span class="consult-field-label">Diagnóstico</span><span class="consult-field-value">${diagPreview}</span></div>
                <div class="consult-field"><span class="consult-field-label">Tratamiento</span><span class="consult-field-value">${tratPreview}</span></div>
                ${c.queueReason ? `<div class="consult-field"><span class="consult-field-label">Motivo</span><span class="consult-field-value">${c.queueReason}</span></div>` : ""}
            </div>
            <div class="consult-card-right">
                <div class="consult-author">${c.createdBy||"Sistema"}</div>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
            </div>
        </div>`;
    }).join("");
}

function renderPatientFullCard() {
    if (!currentPatient) return;
    const p = currentPatient;
    const patientConsults = consultations.filter(c => c.patientId === p.id).sort((a,b)=>new Date(b.date)-new Date(a.date));
    const lastConsult = patientConsults[0];

    const lastDx = lastConsult?.diagnostico ? lastConsult.diagnostico.substring(0,100)+"..." : "Sin diagnóstico previo";
    const currentTx = p.currentTreatment || lastConsult?.tratamiento || "Sin tratamiento registrado";
    const notaImp = lastConsult?.notaImportante || lastConsult?.evolucion_nota || null;
    const alertas = p.alerts || null;

    document.getElementById("patientFullCard").innerHTML = `
        <div class="pfc-header">
            <div class="pfc-avatar">${p.name.split(" ").slice(0,2).map(n=>n[0]).join("").toUpperCase()}</div>
            <div class="pfc-main">
                <div class="pfc-name">${p.name}</div>
                <div class="pfc-row">
                    <span class="pfc-tag">🎂 ${p.age} años</span>
                    <span class="pfc-tag">⚧ ${p.sex}</span>
                    ${p.dob ? `<span class="pfc-tag">📅 ${formatDate(p.dob)}</span>` : ""}
                    ${p.phone ? `<span class="pfc-tag">📞 ${p.phone}</span>` : ""}
                    ${p.occupation ? `<span class="pfc-tag">💼 ${p.occupation}</span>` : ""}
                    ${p.address ? `<span class="pfc-tag">📍 ${p.address}</span>` : ""}
                </div>
            </div>
        </div>
        <div class="pfc-grid">
            <div class="pfc-item ${p.allergies && p.allergies !== 'Ninguna conocida' ? 'pfc-alert' : ''}">
                <div class="pfc-item-label">Alergias</div>
                <div class="pfc-item-value">${p.allergies || "No registradas"}</div>
            </div>
            ${p.chronicConditions ? `<div class="pfc-item pfc-alert"><div class="pfc-item-label">🩺 Padecimientos crónicos</div><div class="pfc-item-value">${p.chronicConditions}</div></div>` : ""}
            ${alertas ? `<div class="pfc-item pfc-alert"><div class="pfc-item-label">⚠ Alertas médicas</div><div class="pfc-item-value">${alertas}</div></div>` : ""}
            <div class="pfc-item">
                <div class="pfc-item-label">Último diagnóstico</div>
                <div class="pfc-item-value">${lastDx}</div>
            </div>
            <div class="pfc-item">
                <div class="pfc-item-label">Tratamiento actual</div>
                <div class="pfc-item-value">${currentTx}</div>
            </div>
            ${notaImp ? `<div class="pfc-item pfc-nota full-span"><div class="pfc-item-label">📌 Nota de consulta anterior</div><div class="pfc-item-value">${notaImp}</div></div>` : ""}
        </div>`;
}

function createNewConsultation() {
    if (!currentPatient) return;
    const consult = {
        id: Date.now(), patientId: currentPatient.id,
        date: new Date().toISOString(),
        createdBy: currentUser?.displayName||"Sistema",
        tipoNota: "historia",
        ahf: "", apnp_otros: "",
        app_enfermedades: "", app_cirugias: "", app_traumatismos: "",
        app_alergias: "", app_transfusiones: "", app_medicamentos: "",
        padecimiento_inicio: "", padecimiento_sintomas: "",
        sis_cardiovascular: "", sis_respiratorio: "", sis_digestivo: "",
        sis_neurologico: "", sis_urinario: "", sis_musculoesqueletico: "",
        sis_piel: "", sis_endocrino: "", sis_genitoreproductivo: "", sis_psiquiatrico: "",
        sv_tas: "", sv_tad: "", sv_fc: "", sv_fr: "", sv_temp: "",
        sv_spo2: "", sv_glucemia: "", sv_peso: "", sv_talla: "", sv_dolor: "", sv_habitus: "",
        exp_cabeza: "", exp_torax: "", exp_abdomen: "",
        exp_extremidades: "", exp_neurologico: "", exp_genitourinario: "", exp_otros: "",
        estudios_previos: "", estudios_imagen: "", estudios_solicitados: "",
        diagnostico: "", diagnostico_secundario: "", pronostico_detalle: "",
        tratamiento: "", indicaciones_reposo: "", indicaciones_dieta: "",
        indicaciones_cita: "", indicaciones_referencia: "",
        medicamentos: [],
        evolucion_clinica: "", evol_ta: "", evol_fc: "", evol_fr: "",
        evol_temp: "", evol_spo2: "", evol_peso: "",
        evolucion_resultados: "", evolucion_diagnostico: "", evolucion_tratamiento: "",
        urg_tas: "", urg_tad: "", urg_fc: "", urg_fr: "", urg_temp: "",
        urg_spo2: "", urg_glucemia: "", urg_glasgow: "",
        urg_motivo: "", urg_exploracion: "", urg_estudios: "",
        urg_diagnostico: "", urg_tratamiento: "",
        notaImportante: "", evolucion_nota: "",
        triageLevel: null, triageData: null, status: "active", attachments: []
    };

    // Autocargar antecedentes de la consulta anterior
    const prevConsults = consultations.filter(c => c.patientId === currentPatient.id).sort((a, b) => new Date(b.date) - new Date(a.date));
    if (prevConsults.length > 0) {
        const prev = prevConsults[0];
        // Copiar secciones de antecedentes
        consult.ahf = prev.ahf || "";
        consult.apnp_otros = prev.apnp_otros || "";
        consult.radio_tabaquismo = prev.radio_tabaquismo || "Negativo";
        consult.radio_alcoholismo = prev.radio_alcoholismo || "Negativo";
        consult.radio_toxicomanias = prev.radio_toxicomanias || "Negativo";
        consult.radio_actfisica = prev.radio_actfisica || "Sedentario";
        consult.tabaquismo_detalle = prev.tabaquismo_detalle || "";
        consult.alcoholismo_detalle = prev.alcoholismo_detalle || "";
        consult.toxicomanias_detalle = prev.toxicomanias_detalle || "";
        consult.actfisica_detalle = prev.actfisica_detalle || "";
        consult.app_enfermedades = prev.app_enfermedades || "";
        consult.app_cirugias = prev.app_cirugias || "";
        consult.app_traumatismos = prev.app_traumatismos || "";
        consult.app_alergias = prev.app_alergias || "";
        consult.app_transfusiones = prev.app_transfusiones || "";
        consult.app_medicamentos = prev.app_medicamentos || "";
    }

    consultations.push(consult);
    saveConsultations();
    currentConsultation = consult;
    navigate("medicalRecord");
    renderMedicalRecord();
}

function openConsultation(consultId) {
    currentConsultation = consultations.find(c => c.id === consultId);
    if (!currentConsultation) return;
    if (!currentPatient || currentPatient.id !== currentConsultation.patientId) {
        currentPatient = patients.find(p => p.id === currentConsultation.patientId);
    }
    navigate("medicalRecord");
    renderMedicalRecord();
}

// =============================================
//  EXPEDIENTE / CONSULTA  (NOM-004-SSA3-2012)
// =============================================
function renderMedicalRecord() {
    if (!currentConsultation || !currentPatient) return;

    document.getElementById("patientName").textContent = currentPatient.name;
    document.getElementById("consultationDateLabel").textContent = "Consulta del " + formatDateFull(currentConsultation.date);

    // Triage banner
    const banner = document.getElementById("triageAlertBanner");
    if (currentConsultation.triageLevel && currentConsultation.triageData) {
        const td = currentConsultation.triageData;
        banner.className = `triage-alert-banner triage-banner-${td.color}`;
        banner.classList.remove("hidden");
        banner.innerHTML = `<strong>Triage:</strong> Nivel ${td.number} — ${td.label} &nbsp;·&nbsp; Motivo: ${td.reason||"—"} &nbsp;·&nbsp; FC: ${td.vitals?.FC||"—"} lpm &nbsp; TA: ${td.vitals?.TAS||"—"}/${td.vitals?.TAD||"—"} mmHg &nbsp; SpO₂: ${td.vitals?.spo2||"—"}%`;
    } else {
        banner.classList.add("hidden");
    }

    // Summary bar
    const allConsults = consultations.filter(c => c.patientId === currentPatient.id && c.id !== currentConsultation.id).sort((a,b)=>new Date(b.date)-new Date(a.date));
    const summaryBar = document.getElementById("recordSummaryBar");
    if (allConsults.length > 0) {
        const prev = allConsults[0];
        const p = currentPatient;
        summaryBar.classList.remove("hidden");
        summaryBar.innerHTML = `
            <div class="rsb-label">Resumen del paciente</div>
            <div class="rsb-items">
                ${p.allergies ? `<div class="rsb-item rsb-warn"><span>⚠</span><div><b>Alergias:</b> ${p.allergies}</div></div>` : ""}
                ${p.chronicConditions ? `<div class="rsb-item rsb-warn"><span>🩺</span><div><b>Crónicos:</b> ${p.chronicConditions}</div></div>` : ""}
                ${p.alerts ? `<div class="rsb-item rsb-warn"><span>🚨</span><div><b>Alertas:</b> ${p.alerts}</div></div>` : ""}
                ${prev.diagnostico ? `<div class="rsb-item"><span>🧾</span><div><b>Último Dx:</b> ${prev.diagnostico.substring(0,80)}</div></div>` : ""}
                ${prev.tratamiento ? `<div class="rsb-item"><span>💊</span><div><b>Tratamiento previo:</b> ${prev.tratamiento.substring(0,80)}</div></div>` : ""}
                ${(prev.notaImportante||prev.evolucion_nota) ? `<div class="rsb-item rsb-nota"><span>📌</span><div><b>Nota anterior:</b> ${(prev.notaImportante||prev.evolucion_nota)}</div></div>` : ""}
            </div>`;
    } else {
        summaryBar.classList.add("hidden");
    }

    // Restore tab
    const tipoNota = currentConsultation.tipoNota || "historia";
    currentTab = tipoNota;
    document.querySelectorAll(".record-tab-content").forEach(t => t.classList.remove("active"));
    document.querySelectorAll(".record-tab").forEach(b => b.classList.remove("active"));
    const tabEl = document.getElementById("tab-" + tipoNota);
    if (tabEl) tabEl.classList.add("active");
    const tabBtn = document.querySelector(`.record-tab[data-tab="${tipoNota}"]`);
    if (tabBtn) tabBtn.classList.add("active");

    // Fill all fields
    fillRecordFields();

    // Read-only if enfermero
    const isReadOnly = !can("canWriteMedicalNotes");
    setRecordReadOnly(isReadOnly);
    const dropZone = document.getElementById("attachDropZone");
    if (dropZone) dropZone.style.display = isReadOnly ? "none" : "";

    // IMC auto-calc
    setupIMCCalc();
    setupRecordActions();
    renderAttachments();
    setupAttachments();
    setupAutocomplete();
    setupAbbreviationDetection();
    renderMedicamentos();
    if (typeof abrevInit === "function") abrevInit();
    if (!isReadOnly) { startAutoSave(); setupAutoSaveEvents(); }
}

// Lista de todos los campos del expediente
const ALL_RECORD_FIELDS = [
    // AHF estructurado (nuevo)
    "hf-madre","hf-padre","hf-abp","hf-abpa","hf-abm","hf-abma","hf-hijos","hf-herm","hf-otros",
    // APNP
    "pnp-ocu","pnp-esc","pnp-ec","pnp-emb","pnp-mac","pnp-vac",
    "apnp_otros",
    // APP extendido (nuevo: pp-deg, pp-neo, pp-ets + los originales)
    "app_enfermedades","app_cirugias","app_traumatismos","app_alergias","app_transfusiones","app_medicamentos",
    "pp-deg","pp-neo","pp-ets",
    // Padecimiento actual
    "padecimiento_inicio","padecimiento_sintomas",
    "sis_cardiovascular","sis_respiratorio","sis_digestivo","sis_neurologico","sis_urinario",
    "sis_musculoesqueletico","sis_piel","sis_endocrino","sis_genitoreproductivo","sis_psiquiatrico",
    // Signos vitales
    "sv_tas","sv_tad","sv_fc","sv_fr","sv_temp","sv_spo2","sv_glucemia","sv_peso","sv_talla","sv_dolor","sv_habitus",
    // Exploración por segmentos
    "exp_cabeza","exp_torax","exp_abdomen","exp_extremidades","exp_neurologico","exp_genitourinario","exp_otros",
    // Estudios
    "estudios_previos","estudios_imagen","estudios_solicitados",
    // Diagnóstico y pronóstico
    "diagnostico","diagnostico_secundario","pronostico_detalle",
    // Tratamiento
    "tratamiento","indicaciones_reposo","indicaciones_dieta","indicaciones_cita","indicaciones_referencia",
    // Nota importante e historia (en tab Historia)
    "notaImportante","evolucion_nota",
    // Tab Nota Médica
    "evolucion_nota_imp","evolucion_clinica",
    "evol_ta","evol_fc","evol_fr","evol_temp","evol_spo2","evol_peso",
    "evolucion_resultados","evolucion_diagnostico","evolucion_tratamiento",
    // Tab Urgencias
    "urg_tas","urg_tad","urg_fc","urg_fr","urg_temp","urg_spo2","urg_glucemia","urg_glasgow",
    "urg_motivo","urg_exploracion","urg_estudios","urg_diagnostico","urg_tratamiento",
];

function fillRecordFields() {
    ALL_RECORD_FIELDS.forEach(f => {
        // Los IDs con guión no son válidos como clave directa de objeto en algunos contextos
        const el = document.getElementById(f);
        if (el) el.value = currentConsultation[f] || "";
    });
    // Compatibilidad con campo ahf legacy (texto libre antiguo) — si existe y no hay hf-madre, mostrarlo en hf-otros
    if (currentConsultation.ahf && !currentConsultation["hf-otros"]) {
        const el = document.getElementById("hf-otros");
        if (el) el.value = currentConsultation.ahf;
    }
    // Radios APNP
    ["tabaquismo","alcoholismo","toxicomanias","actfisica"].forEach(name => {
        const val = currentConsultation["radio_" + name] || (name === "actfisica" ? "Sedentario" : "Negativo");
        const radio = document.querySelector(`input[name="${name}"][value="${val}"]`);
        if (radio) radio.checked = true;
    });
    // Radio pronóstico
    if (currentConsultation.pronostico_radio) {
        const r = document.querySelector(`input[name="pronostico"][value="${currentConsultation.pronostico_radio}"]`);
        if (r) r.checked = true;
    }
    // Radio destino urgencias
    if (currentConsultation.destino_urg) {
        const r = document.querySelector(`input[name="destino_urg"][value="${currentConsultation.destino_urg}"]`);
        if (r) r.checked = true;
    }
    const ddEl = document.getElementById("urg_destino_detalle");
    if (ddEl) ddEl.value = currentConsultation.urg_destino_detalle || "";

    // Detalles APNP
    ["tabaquismo","alcoholismo","toxicomanias","actfisica"].forEach(name => {
        const el = document.getElementById(name + "_detalle");
        if (el) el.value = currentConsultation[name + "_detalle"] || "";
    });
    // IMC
    calcIMC();
    
    // Cargar información de firma
    const medEl = document.getElementById("firma_medico");
    if (medEl) medEl.value = currentConsultation.firma_medico || "";
    const cedulaEl = document.getElementById("firma_cedula");
    if (cedulaEl) cedulaEl.value = currentConsultation.firma_cedula || "";
    const tipoEl = document.getElementById("firma_tipo");
    if (tipoEl) tipoEl.value = currentConsultation.firma_tipo || "electronica";
    const fechaEl = document.getElementById("firma_fecha");
    if (fechaEl) fechaEl.value = currentConsultation.firma_fecha || "";
    
    // Mostrar/ocultar info de firma
    const firmaInfo = document.getElementById("firmaInfo");
    const btnFirmar = document.querySelector("button[onclick='firmarExpediente()']");
    const btnLimpiar = document.getElementById("btnLimpiarFirma");
    if (currentConsultation.firma_medico && currentConsultation.firma_fecha) {
        if (firmaInfo) {
            firmaInfo.style.display = "block";
            const infoText = document.getElementById("firmaInfoText");
            if (infoText) {
                infoText.innerHTML = `<div>Médico: ${currentConsultation.firma_medico}</div>
                <div>Firma: ${currentConsultation.firma_tipo || "electrónica"}</div>
                <div>Fecha: ${currentConsultation.firma_fecha}</div>`;
            }
        }
        if (btnFirmar) btnFirmar.style.display = "none";
        if (btnLimpiar) btnLimpiar.style.display = "block";
    } else {
        if (firmaInfo) firmaInfo.style.display = "none";
        if (btnFirmar) btnFirmar.style.display = "block";
        if (btnLimpiar) btnLimpiar.style.display = "none";
    }
}

function setRecordReadOnly(isReadOnly) {
    ALL_RECORD_FIELDS.forEach(f => {
        const el = document.getElementById(f);
        if (el) el.disabled = isReadOnly;
    });
    document.querySelectorAll(".apnp-radios input, .pronostico-radios input, .destino-radios input").forEach(el => el.disabled = isReadOnly);
    document.querySelectorAll(".apnp-detail").forEach(el => el.disabled = isReadOnly);
    const addMedBtn = document.getElementById("btnAgregarMed");
    if (addMedBtn) addMedBtn.style.display = isReadOnly ? "none" : "";
}

function setupIMCCalc() {
    const peso = document.getElementById("sv_peso");
    const talla = document.getElementById("sv_talla");
    if (!peso || !talla) return;
    const handler = () => calcIMC();
    peso.removeEventListener("input", peso._imcHandler);
    talla.removeEventListener("input", talla._imcHandler);
    peso._imcHandler = handler;
    talla._imcHandler = handler;
    peso.addEventListener("input", handler);
    talla.addEventListener("input", handler);
}

function calcIMC() {
    const peso = parseFloat(document.getElementById("sv_peso")?.value);
    const talla = parseFloat(document.getElementById("sv_talla")?.value);
    const imcEl = document.getElementById("sv_imc");
    if (!imcEl) return;
    if (peso && talla) {
        const tallaM = talla / 100;
        const imc = (peso / (tallaM * tallaM)).toFixed(1);
        let cat = "";
        if (imc < 18.5) cat = "Bajo peso";
        else if (imc < 25) cat = "Normal";
        else if (imc < 30) cat = "Sobrepeso";
        else cat = "Obesidad";
        imcEl.value = `${imc} (${cat})`;
    } else {
        imcEl.value = "";
    }
}

// ===== MEDICAMENTOS =====
function agregarMedicamento() {
    if (!currentConsultation) return;
    if (!currentConsultation.medicamentos) currentConsultation.medicamentos = [];
    const med = { id: Date.now(), nombre: "", concentracion: "", dosis: "", via: "", frecuencia: "", duracion: "" };
    currentConsultation.medicamentos.push(med);
    saveConsultations();
    renderMedicamentos();
}

function renderMedicamentos() {
    const list = document.getElementById("medicamentosList");
    if (!list || !currentConsultation) return;
    const meds = currentConsultation.medicamentos || [];
    const isReadOnly = !can("canWriteMedicalNotes");

    if (meds.length === 0) {
        list.innerHTML = `<div class="med-empty">Sin medicamentos prescritos. Use el botón "Agregar medicamento" o el campo de texto libre abajo.</div>`;
        return;
    }

    list.innerHTML = meds.map((m, idx) => `
        <div class="med-row" data-id="${m.id}">
            <div class="med-num">${idx + 1}</div>
            <div class="med-fields">
                <input class="med-input" type="text" placeholder="Nombre del medicamento" value="${m.nombre||''}" ${isReadOnly?'disabled':''} onchange="updateMedicamento(${m.id},'nombre',this.value)">
                <input class="med-input med-conc" type="text" placeholder="Concentración" value="${m.concentracion||''}" ${isReadOnly?'disabled':''} onchange="updateMedicamento(${m.id},'concentracion',this.value)">
                <input class="med-input med-dosis" type="text" placeholder="Dosis" value="${m.dosis||''}" ${isReadOnly?'disabled':''} onchange="updateMedicamento(${m.id},'dosis',this.value)">
                <select class="med-input med-via" ${isReadOnly?'disabled':''} onchange="updateMedicamento(${m.id},'via',this.value)">
                    <option value="">Vía...</option>
                    <option ${m.via==='VO'?'selected':''}>VO</option>
                    <option ${m.via==='IV'?'selected':''}>IV</option>
                    <option ${m.via==='IM'?'selected':''}>IM</option>
                    <option ${m.via==='SC'?'selected':''}>SC</option>
                    <option ${m.via==='SL'?'selected':''}>SL</option>
                    <option ${m.via==='Tópica'?'selected':''}>Tópica</option>
                    <option ${m.via==='Inhalada'?'selected':''}>Inhalada</option>
                </select>
                <input class="med-input med-freq" type="text" placeholder="Frecuencia (ej: c/8h)" value="${m.frecuencia||''}" ${isReadOnly?'disabled':''} onchange="updateMedicamento(${m.id},'frecuencia',this.value)">
                <input class="med-input med-dur" type="text" placeholder="Duración (ej: 7 días)" value="${m.duracion||''}" ${isReadOnly?'disabled':''} onchange="updateMedicamento(${m.id},'duracion',this.value)">
            </div>
            ${!isReadOnly ? `<button class="med-delete" onclick="eliminarMedicamento(${m.id})" title="Eliminar">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>
            </button>` : ''}
        </div>`).join("");
}

function updateMedicamento(id, field, value) {
    if (!currentConsultation) return;
    const med = (currentConsultation.medicamentos || []).find(m => m.id === id);
    if (med) { med[field] = value; saveConsultations(); }
}

function eliminarMedicamento(id) {
    if (!currentConsultation) return;
    currentConsultation.medicamentos = (currentConsultation.medicamentos || []).filter(m => m.id !== id);
    saveConsultations();
    renderMedicamentos();
}

// ===== GUARDAR RECORD =====
function setupRecordActions() {
    const el = document.getElementById("recordFormActions");
    if (!el) return;
    const headerEl = document.getElementById("recordHeaderActions");

    const pdfBtns = `
        <button class="btn-secondary" onclick="abrevIniciarExport('patient')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            PDF Paciente</button>
        <button class="btn-secondary" onclick="abrevIniciarExport('doctor')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            PDF Médico</button>`;

    if (headerEl) headerEl.innerHTML = pdfBtns;

    if (can("canWriteMedicalNotes")) {
        el.innerHTML = `
            <button class="btn-secondary" onclick="navigate('consultationHistory')">Cancelar</button>
            <button class="btn-secondary" onclick="saveRecord()">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/></svg>
                Guardar</button>
            <button class="btn-primary" onclick="closeConsultation()">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>
                Marcar como Atendido</button>`;
    } else {
        el.innerHTML = `<p class="readonly-note">Vista de solo lectura — Solo el médico puede editar notas clínicas.</p>`;
    }
}

function collectRecordFields() {
    if (!currentConsultation) return;
    ALL_RECORD_FIELDS.forEach(f => {
        const el = document.getElementById(f);
        if (el) currentConsultation[f] = el.value;
    });
    // Radios
    ["tabaquismo","alcoholismo","toxicomanias","actfisica"].forEach(name => {
        const checked = document.querySelector(`input[name="${name}"]:checked`);
        if (checked) currentConsultation["radio_" + name] = checked.value;
        const detail = document.getElementById(name + "_detalle");
        if (detail) currentConsultation[name + "_detalle"] = detail.value;
    });
    const pronostico = document.querySelector('input[name="pronostico"]:checked');
    if (pronostico) currentConsultation.pronostico_radio = pronostico.value;
    const destino = document.querySelector('input[name="destino_urg"]:checked');
    if (destino) currentConsultation.destino_urg = destino.value;
    const dd = document.getElementById("urg_destino_detalle");
    if (dd) currentConsultation.urg_destino_detalle = dd.value;
    
    // Guardar datos de firma
    const cedulaEl = document.getElementById("firma_cedula");
    if (cedulaEl) currentConsultation.firma_cedula = cedulaEl.value;
    const tipoEl = document.getElementById("firma_tipo");
    if (tipoEl) currentConsultation.firma_tipo = tipoEl.value;
    
    currentConsultation.tipoNota = currentTab;
}

function saveRecord() {
    collectRecordFields();
    saveConsultations();
    showToast("Consulta guardada.", "success");
    showAutoSave();
}

function closeConsultation() {
    collectRecordFields();
    if (!currentConsultation) return;
    currentConsultation.status = "closed";
    if (currentPatient && currentConsultation.tratamiento) {
        currentPatient.currentTreatment = currentConsultation.tratamiento;
        savePatients();
    }
    saveConsultations();
    showToast("Consulta cerrada — paciente marcado como atendido.", "success");
    navigate("consultationHistory");
}

// ===== AUTORÍA Y FIRMA =====
function firmarExpediente() {
    if (!currentConsultation || !currentUser) return;
    if (!currentConsultation.tratamiento && !currentConsultation.diagnostico) {
        showToast("Por favor completa al menos el diagnóstico antes de firmar.", "error");
        return;
    }
    
    const tipo = document.getElementById("firma_tipo")?.value || "electronica";
    const cedula = document.getElementById("firma_cedula")?.value || "";
    const ahora = new Date().toLocaleString("es-MX", { weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    
    currentConsultation.firma_medico = currentUser.displayName;
    currentConsultation.firma_cedula = cedula;
    currentConsultation.firma_tipo = tipo;
    currentConsultation.firma_fecha = ahora;
    
    collectRecordFields();
    saveConsultations();
    fillRecordFields();
    showToast("Expediente firmado correctamente.", "success");
}

function limpiarFirma() {
    if (!currentConsultation) return;
    if (confirm("¿Estás seguro de que deseas remover la firma del expediente?")) {
        delete currentConsultation.firma_medico;
        delete currentConsultation.firma_cedula;
        delete currentConsultation.firma_tipo;
        delete currentConsultation.firma_fecha;
        saveConsultations();
        fillRecordFields();
        showToast("Firma removida del expediente.", "success");
    }
}

// ===== AUTOGUARDADO =====
function startAutoSave() {
    stopAutoSave();
    autoSaveTimer = setInterval(saveCurrentRecord, 30000);
}
function stopAutoSave() { if (autoSaveTimer) clearInterval(autoSaveTimer); }
function saveCurrentRecord() {
    if (!currentConsultation) return;
    collectRecordFields();
    saveConsultations();
    showAutoSave();
}
function setupAutoSaveEvents() {
    ALL_RECORD_FIELDS.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener("input", saveCurrentRecord);
    });
}
function showAutoSave() {
    const el = document.getElementById("autoSaveText");
    const dot = document.querySelector(".save-dot");
    if (!el) return;
    el.textContent = "Guardando…";
    if (dot) dot.style.background = "#f59e0b";
    setTimeout(() => { el.textContent = "Guardado"; if (dot) dot.style.background = "#22c55e"; }, 800);
}

// =============================================
//  ARCHIVOS ADJUNTOS
// =============================================
function setupAttachments() {
    const input = document.getElementById("attachInput");
    const zone  = document.getElementById("attachDropZone");
    if (!input || !zone || !can("canWriteMedicalNotes")) return;

    input.onchange = e => handleFiles(e.target.files);
    zone.ondragover = e => { e.preventDefault(); zone.classList.add("drag-over"); };
    zone.ondragleave = () => zone.classList.remove("drag-over");
    zone.ondrop = e => { e.preventDefault(); zone.classList.remove("drag-over"); handleFiles(e.dataTransfer.files); };
}

function handleFiles(files) {
    if (!currentConsultation) return;
    if (!currentConsultation.attachments) currentConsultation.attachments = [];
    const maxSize = 20 * 1024 * 1024;

    Array.from(files).forEach(file => {
        if (file.size > maxSize) { showToast(`${file.name} supera el límite de 20 MB.`, "error"); return; }
        const reader = new FileReader();
        reader.onload = e => {
            currentConsultation.attachments.push({ id: Date.now() + Math.random(), name: file.name, type: file.type, size: file.size, data: e.target.result, uploadedAt: new Date().toISOString() });
            saveConsultations();
            renderAttachments();
        };
        reader.readAsDataURL(file);
    });
}

function renderAttachments() {
    const list = document.getElementById("attachmentsList");
    if (!list || !currentConsultation) return;
    const attachments = currentConsultation.attachments || [];

    if (attachments.length === 0) { list.innerHTML = ""; return; }

    list.innerHTML = attachments.map(a => {
        const isImg = a.type?.startsWith("image/");
        const isPdf = a.type === "application/pdf";
        const icon = isImg ? "🖼" : isPdf ? "📄" : "📁";
        const sizeMB = (a.size / 1024 / 1024).toFixed(2);
        const canDelete = can("canWriteMedicalNotes");
        return `<div class="attach-item">
            <div class="attach-icon">${icon}</div>
            <div class="attach-info">
                <div class="attach-name">${a.name}</div>
                <div class="attach-meta">${sizeMB} MB · ${formatDate(a.uploadedAt)}</div>
            </div>
            <div class="attach-actions">
                ${isImg ? `<button class="attach-btn" onclick="previewAttachment('${a.id}')">Vista previa</button>` : ""}
                <a class="attach-btn" href="${a.data}" download="${a.name}">Descargar</a>
                ${canDelete ? `<button class="attach-btn attach-delete" onclick="deleteAttachment('${a.id}')">Eliminar</button>` : ""}
            </div>
        </div>`;
    }).join("");
}

function deleteAttachment(attachId) {
    if (!currentConsultation) return;
    currentConsultation.attachments = (currentConsultation.attachments||[]).filter(a => a.id != attachId);
    saveConsultations();
    renderAttachments();
}

function previewAttachment(attachId) {
    const a = (currentConsultation?.attachments||[]).find(x => x.id == attachId);
    if (!a) return;
    const win = window.open();
    win.document.write(`<img src="${a.data}" style="max-width:100%;height:auto;">`);
}

// =============================================
//  EDITAR DATOS DEL PACIENTE
// =============================================
function openEditPatientModal() {
    if (!currentPatient) return;
    const p = currentPatient;
    document.getElementById("editName").value = p.name || "";
    document.getElementById("editAge").value = p.age || "";
    document.getElementById("editSex").value = p.sex || "";
    document.getElementById("editAddress").value = p.address || "";
    document.getElementById("editPhone").value = p.phone || "";
    document.getElementById("editDob").value = p.dob || "";
    document.getElementById("editEmail").value = p.email || "";
    document.getElementById("editOccupation").value = p.occupation || "";
    document.getElementById("editEmergencyContact").value = p.emergencyContact || "";
    document.getElementById("editAllergies").value = p.allergies || "";
    document.getElementById("editChronicConditions").value = p.chronicConditions || "";
    document.getElementById("editCurrentTreatment").value = p.currentTreatment || "";
    document.getElementById("editAlerts").value = p.alerts || "";
    document.getElementById("editPatientModal").classList.remove("hidden");
}

function saveEditedPatient() {
    if (!currentPatient) return;
    currentPatient.name = document.getElementById("editName").value.trim() || currentPatient.name;
    currentPatient.age = document.getElementById("editAge").value || currentPatient.age;
    currentPatient.sex = document.getElementById("editSex").value || currentPatient.sex;
    currentPatient.address = document.getElementById("editAddress").value.trim() || currentPatient.address;
    currentPatient.phone = document.getElementById("editPhone").value.trim();
    currentPatient.dob = document.getElementById("editDob").value;
    currentPatient.email = document.getElementById("editEmail").value.trim();
    currentPatient.occupation = document.getElementById("editOccupation").value.trim();
    currentPatient.emergencyContact = document.getElementById("editEmergencyContact").value.trim();
    currentPatient.allergies = document.getElementById("editAllergies").value.trim();
    currentPatient.chronicConditions = document.getElementById("editChronicConditions").value.trim();
    currentPatient.currentTreatment = document.getElementById("editCurrentTreatment").value.trim();
    currentPatient.alerts = document.getElementById("editAlerts").value.trim();
    savePatients();
    closeModal("editPatientModal");
    showToast("Datos del paciente actualizados.", "success");
    renderConsultationHistory();
}

// =============================================
//  TRIAGE
// =============================================
function calcularTriage() {
    const name   = document.getElementById("triageName").value.trim();
    const age    = parseInt(document.getElementById("triageAge").value) || 0;
    const sex    = document.getElementById("triageSex").value;
    const reason = document.getElementById("triageReason").value.trim();
    const notes  = document.getElementById("triageNotes").value.trim();
    if (!name || !age || !reason) { showToast("Completa nombre, edad y motivo.", "error"); return; }

    const vitals = {
        FC:   parseInt(document.getElementById("triageFC").value)   || null,
        FR:   parseInt(document.getElementById("triageFR").value)   || null,
        TAS:  parseInt(document.getElementById("triageTAS").value)  || null,
        TAD:  parseInt(document.getElementById("triageTAD").value)  || null,
        temp: parseFloat(document.getElementById("triageTemp").value) || null,
        spo2: parseInt(document.getElementById("triageSpo2").value) || null,
        gluc: parseInt(document.getElementById("triageGluc").value) || null,
        dolor: parseInt(document.getElementById("triageDolor").value) || 0
    };

    let score = 0; let flags = [];
    if (document.getElementById("sym_inconsciencia").checked) { score+=100; flags.push("Inconsciencia"); }
    if (document.getElementById("sym_paro").checked)          { score+=100; flags.push("Paro cardiorrespiratorio"); }
    if (document.getElementById("sym_dificultad_resp").checked){ score+=50; flags.push("Dificultad respiratoria severa"); }
    if (document.getElementById("sym_dolor_toracico").checked) { score+=50; flags.push("Dolor torácico intenso"); }
    if (document.getElementById("sym_convulsiones").checked)   { score+=50; flags.push("Convulsiones"); }
    if (document.getElementById("sym_sangrado_mayor").checked) { score+=50; flags.push("Sangrado mayor"); }
    if (vitals.FC!==null && (vitals.FC<40||vitals.FC>150))      { score+=50; flags.push("FC crítica"); }
    if (vitals.spo2!==null && vitals.spo2<90)                   { score+=50; flags.push("SpO₂ <90%"); }
    if (vitals.TAS!==null && (vitals.TAS<80||vitals.TAS>200))   { score+=40; flags.push("TA crítica"); }
    if (vitals.FR!==null && (vitals.FR<8||vitals.FR>30))        { score+=40; flags.push("FR anormal"); }
    if (vitals.temp!==null && vitals.temp>=40)                  { score+=30; flags.push("Hipertermia ≥40°C"); }
    if (document.getElementById("sym_alteracion_consciencia").checked){ score+=25; flags.push("Alteración consciencia"); }
    if (document.getElementById("sym_vomito_persistente").checked)   { score+=20; flags.push("Vómito persistente"); }
    if (document.getElementById("sym_fiebre_alta").checked)          { score+=20; flags.push("Fiebre alta"); }
    if (document.getElementById("sym_trauma").checked)               { score+=20; flags.push("Trauma"); }
    if (vitals.spo2!==null && vitals.spo2>=90&&vitals.spo2<94)  { score+=25; flags.push("SpO₂ 90–94%"); }
    if (vitals.FC!==null && (vitals.FC<50||vitals.FC>120))      { score+=15; flags.push("FC alterada"); }
    if (vitals.dolor>=8) { score+=35; flags.push("Dolor severo"); } else if (vitals.dolor>=5) { score+=20; flags.push("Dolor moderado"); } else if (vitals.dolor>=3) { score+=5; }
    if (age<2||age>80) score+=10;
    if (document.getElementById("sym_dolor_moderado").checked) score+=10;
    if (document.getElementById("sym_infeccion_leve").checked) score+=2;

    let nivel;
    if (score>=100)     nivel={number:1,label:"Reanimación",color:"rojo",icon:"🔴",wait:"Atención inmediata",description:"Riesgo vital inmediato. Requiere intervención de reanimación."};
    else if (score>=50) nivel={number:2,label:"Emergencia",color:"naranja",icon:"🟠",wait:"≤ 10 minutos",description:"Situación de riesgo vital. Evaluación médica urgente."};
    else if (score>=25) nivel={number:3,label:"Urgencia",color:"amarillo",icon:"🟡",wait:"≤ 30 minutos",description:"Condición grave pero estable. Atención prioritaria."};
    else if (score>=10) nivel={number:4,label:"Urgencia menor",color:"verde",icon:"🟢",wait:"≤ 60 minutos",description:"Condición no urgente. Puede esperar sin riesgo."};
    else                nivel={number:5,label:"No urgente",color:"azul",icon:"🔵",wait:"≤ 120 minutos",description:"Sin urgencia. Puede ser referido a consulta externa."};

    const entry = { id:Date.now(), name, age, sex, reason, notes, vitals, level:nivel.number, levelLabel:nivel.label, levelColor:nivel.color, score, flags, timestamp:new Date().toISOString(), registeredBy:currentUser?.displayName||"Enfermero/a", active:true };
    triageQueue.push(entry);
    saveTriageQueue();

    const resultDiv = document.getElementById("triageResult");
    resultDiv.className = `triage-result triage-result-${nivel.color}`;
    resultDiv.classList.remove("hidden");
    resultDiv.innerHTML = `
        <div class="triage-result-header">
            <div class="triage-level-badge triage-${nivel.color}">
                <span>${nivel.icon}</span>
                <div><div class="triage-level-num">Nivel ${nivel.number}</div><div class="triage-level-label">${nivel.label}</div></div>
            </div>
            <div class="triage-wait"><div class="triage-wait-label">Tiempo de espera máximo</div><div class="triage-wait-time">${nivel.wait}</div></div>
        </div>
        <p class="triage-description">${nivel.description}</p>
        ${flags.length>0?`<div class="triage-flags"><div class="flags-title">Hallazgos detectados:</div><div class="flags-list">${flags.map(f=>`<span class="flag-tag">${f}</span>`).join("")}</div></div>`:""}
        <div class="triage-vitals-summary">
            ${vitals.FC?`<span>FC: <b>${vitals.FC}</b> lpm</span>`:""}
            ${vitals.TAS?`<span>TA: <b>${vitals.TAS}/${vitals.TAD}</b> mmHg</span>`:""}
            ${vitals.FR?`<span>FR: <b>${vitals.FR}</b> rpm</span>`:""}
            ${vitals.spo2?`<span>SpO₂: <b>${vitals.spo2}</b>%</span>`:""}
            ${vitals.temp?`<span>Temp: <b>${vitals.temp}</b>°C</span>`:""}
            ${vitals.gluc?`<span>Glucemia: <b>${vitals.gluc}</b> mg/dL</span>`:""}
        </div>
        <div class="triage-result-actions">
            <button class="btn-secondary" onclick="clearTriageForm()">Nuevo triage</button>
            <button class="btn-primary" onclick="navigate('triageList')">Ver fila de urgencias</button>
        </div>`;
    resultDiv.scrollIntoView({behavior:"smooth",block:"start"});
}

function clearTriageForm() {
    ["triageName","triageAge","triageSex","triageReason","triageFC","triageFR","triageTAS","triageTAD","triageTemp","triageSpo2","triageGluc","triageDolor","triageNotes"].forEach(id=>{const el=document.getElementById(id);if(el)el.value="";});
    document.querySelectorAll(".symptom-check input").forEach(c=>c.checked=false);
    document.getElementById("triageResult").classList.add("hidden");
    window.scrollTo({top:0,behavior:"smooth"});
}

function renderTriageList() {
    const container = document.getElementById("triageQueue");
    if (!container) return;
    const active = triageQueue.filter(t=>t.active).sort((a,b)=>a.level-b.level||new Date(a.timestamp)-new Date(b.timestamp));
    if (active.length===0){container.innerHTML=`<div class="empty-state"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg><p>No hay pacientes en fila de urgencias</p></div>`;return;}
    container.innerHTML = active.map(t=>`
        <div class="triage-queue-card triage-queue-${t.levelColor}">
            <div class="triage-queue-left"><div class="triage-level-circle triage-circle-${t.levelColor}">${t.level}</div></div>
            <div class="triage-queue-body">
                <div class="triage-queue-name">${t.name}</div>
                <div class="triage-queue-meta">${t.age} años · ${t.sex||"—"} · ${t.reason}</div>
                <div class="triage-queue-label triage-${t.levelColor}">${t.levelLabel}</div>
            </div>
            <div class="triage-queue-right">
                <div class="triage-queue-time">${formatTime(t.timestamp)}</div>
                ${can("canWriteMedicalNotes")?`<button class="btn-attend" onclick="attendTriage(${t.id})">Atender</button>`:""}
                <button class="btn-dismiss" onclick="dismissTriage(${t.id})">Alta</button>
            </div>
        </div>`).join("");
}

function attendTriage(triageId) {
    const entry = triageQueue.find(t=>t.id===triageId);
    if(!entry) return;
    let patient = patients.find(p=>p.name.toLowerCase()===entry.name.toLowerCase());
    if(!patient){
        patient={id:Date.now(),name:entry.name,age:entry.age,sex:entry.sex||"No especificado",address:"Urgencias",phone:"",dob:"",email:"",occupation:"",emergencyContact:"",ethnicGroup:"",allergies:"",chronicConditions:"",alerts:"",currentTreatment:"",createdAt:new Date().toISOString(),createdBy:currentUser?.username};
        patients.push(patient); savePatients();
    }
    currentPatient=patient;
    const consult={
        id:Date.now(), patientId:patient.id, date:new Date().toISOString(),
        createdBy:currentUser?.displayName||"Sistema",
        tipoNota: "urgencias",
        ahf:"", apnp_otros:"",
        app_enfermedades:"", app_cirugias:"", app_traumatismos:"", app_alergias:"", app_transfusiones:"", app_medicamentos:"",
        padecimiento_inicio:"", padecimiento_sintomas:"",
        sis_cardiovascular:"", sis_respiratorio:"", sis_digestivo:"", sis_neurologico:"", sis_urinario:"",
        sis_musculoesqueletico:"", sis_piel:"", sis_endocrino:"", sis_genitoreproductivo:"", sis_psiquiatrico:"",
        sv_tas:"", sv_tad:"", sv_fc:"", sv_fr:"", sv_temp:"", sv_spo2:"", sv_glucemia:"", sv_peso:"", sv_talla:"", sv_dolor:"", sv_habitus:"",
        exp_cabeza:"", exp_torax:"", exp_abdomen:"", exp_extremidades:"", exp_neurologico:"", exp_genitourinario:"", exp_otros:"",
        estudios_previos:"", estudios_imagen:"", estudios_solicitados:"",
        diagnostico:"", diagnostico_secundario:"", pronostico_detalle:"",
        tratamiento:"", indicaciones_reposo:"", indicaciones_dieta:"", indicaciones_cita:"", indicaciones_referencia:"",
        medicamentos:[],
        evolucion_clinica:"", evol_ta:"", evol_fc:"", evol_fr:"", evol_temp:"", evol_spo2:"", evol_peso:"",
        evolucion_resultados:"", evolucion_diagnostico:"", evolucion_tratamiento:"",
        urg_tas: entry.vitals?.TAS?.toString()||"", urg_tad: entry.vitals?.TAD?.toString()||"",
        urg_fc: entry.vitals?.FC?.toString()||"", urg_fr: entry.vitals?.FR?.toString()||"",
        urg_temp: entry.vitals?.temp?.toString()||"", urg_spo2: entry.vitals?.spo2?.toString()||"",
        urg_glucemia: entry.vitals?.gluc?.toString()||"", urg_glasgow:"",
        urg_motivo: entry.reason||"", urg_exploracion: entry.notes||"",
        urg_estudios:"", urg_diagnostico:"", urg_tratamiento:"",
        notaImportante:"", evolucion_nota:"",
        triageLevel:`Nivel ${entry.level}`,
        triageData:{...entry.vitals,number:entry.level,label:entry.levelLabel,color:entry.levelColor,reason:entry.reason},
        status:"active", attachments:[]
    };
    consultations.push(consult); saveConsultations();
    currentConsultation=consult;
    entry.active=false; saveTriageQueue();
    navigate("medicalRecord"); renderMedicalRecord();
}

function dismissTriage(triageId) {
    const t=triageQueue.find(x=>x.id===triageId);
    if(t){t.active=false;saveTriageQueue();renderTriageList();}
}

// =============================================
//  ADMIN DE USUARIOS
// =============================================
function renderUserTable() {
    const container = document.getElementById("userTable");
    if (!container) return;
    const roleLabels = { medico:"Médico/a", enfermero:"Enfermero/a", admin:"Administrador" };
    const roleClasses = { medico:"role-medico-pill", enfermero:"role-enfermero-pill", admin:"role-admin-pill" };
    container.innerHTML = `
        <table class="user-table">
            <thead><tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th>Acciones</th></tr></thead>
            <tbody>${systemUsers.map(u=>`
                <tr>
                    <td><code class="username-code">${u.username}</code></td>
                    <td>${u.displayName}</td>
                    <td><span class="role-pill ${roleClasses[u.role]||''}">${roleLabels[u.role]||u.role}</span></td>
                    <td class="table-actions">
                        <button class="btn-table-edit" onclick="openEditUserModal(${u.id})">Editar</button>
                        ${u.id!==currentUser?.id?`<button class="btn-table-delete" onclick="deleteUser(${u.id})">Eliminar</button>`:"<span class='self-label'>Tú</span>"}
                    </td>
                </tr>`).join("")}
            </tbody>
        </table>`;
}

function openAddUserModal() {
    document.getElementById("modalTitle").textContent = "Nuevo Usuario";
    document.getElementById("editUserId").value = "";
    document.getElementById("modalDisplayName").value = "";
    document.getElementById("modalUsername").value = "";
    document.getElementById("modalPassword").value = "";
    document.getElementById("modalRole").value = "";
    document.getElementById("userModal").classList.remove("hidden");
}

function openEditUserModal(userId) {
    const u = systemUsers.find(x=>x.id===userId);
    if (!u) return;
    document.getElementById("modalTitle").textContent = "Editar Usuario";
    document.getElementById("editUserId").value = u.id;
    document.getElementById("modalDisplayName").value = u.displayName;
    document.getElementById("modalUsername").value = u.username;
    document.getElementById("modalPassword").value = "";
    document.getElementById("modalRole").value = u.role;
    document.getElementById("userModal").classList.remove("hidden");
}

function saveUserFromModal() {
    const id = document.getElementById("editUserId").value;
    const displayName = document.getElementById("modalDisplayName").value.trim();
    const username    = document.getElementById("modalUsername").value.trim();
    const password    = document.getElementById("modalPassword").value;
    const role        = document.getElementById("modalRole").value;

    if (!displayName||!username||!role) { showToast("Completa todos los campos obligatorios.", "error"); return; }
    if (!id && !password) { showToast("La contraseña es obligatoria para un usuario nuevo.", "error"); return; }
    if (password && password.length < 8) { showToast("La contraseña debe tener al menos 8 caracteres.", "error"); return; }

    const duplicate = systemUsers.find(u => u.username===username && u.id != id);
    if (duplicate) { showToast("Ese nombre de usuario ya existe.", "error"); return; }

    if (id) {
        const u = systemUsers.find(x=>x.id==id);
        if (u) { u.displayName=displayName; u.username=username; u.role=role; if(password) u.password=password; }
    } else {
        systemUsers.push({ id: Date.now(), username, password, role, displayName });
    }
    saveSystemUsers();
    closeModal("userModal");
    showToast("Usuario guardado.", "success");
    renderUserTable();
}

function deleteUser(userId) {
    if (userId === currentUser?.id) { showToast("No puedes eliminarte a ti mismo.", "error"); return; }
    systemUsers = systemUsers.filter(u=>u.id!==userId);
    saveSystemUsers();
    renderUserTable();
    showToast("Usuario eliminado.", "success");
}

// =============================================
//  MODALES
// =============================================
function closeModal(id) { document.getElementById(id).classList.add("hidden"); }

// =============================================
//  AUTOCOMPLETADO Y ABREVIATURAS
// =============================================
const suggestionsDB = [
    "diabetes mellitus tipo 2","diabetes mellitus tipo 1","diabetes gestacional",
    "hipertensión arterial sistémica","insuficiencia renal crónica","insuficiencia renal aguda",
    "dolor torácico","fiebre sin foco aparente","cefalea tensional","infección respiratoria aguda",
    "gastritis crónica","asma bronquial","neumonía adquirida en la comunidad","infección urinaria",
    "apendicitis aguda","fractura","enfermedad pulmonar obstructiva crónica","hipotiroidismo",
    "hipertiroidismo","anemia","insuficiencia cardíaca","infarto agudo de miocardio","accidente cerebrovascular",
    "pancreatitis aguda","colecistitis aguda","apendicitis","celulitis","dermatitis","conjuntivitis",
    "otitis media aguda","faringoamigdalitis","sinusitis aguda","bronquitis aguda"
];
const abbreviations = {
    "DM":"diabetes mellitus","HTA":"hipertensión arterial","FC":"frecuencia cardiaca",
    "TA":"tensión arterial","FR":"frecuencia respiratoria","ICC":"insuficiencia cardíaca congestiva",
    "ERC":"enfermedad renal crónica","IRA":"insuficiencia renal aguda","IAM":"infarto agudo de miocardio",
    "ACV":"accidente cerebrovascular","EVC":"evento vascular cerebral","IVU":"infección de vías urinarias",
    "PCR":"proteína C reactiva","BH":"biometría hemática","QS":"química sanguínea","EGO":"examen general de orina",
    "Tx":"tratamiento","Dx":"diagnóstico","Rx":"radiografía","Hb":"hemoglobina","Ht":"hematocrito",
    "VO":"vía oral","IV":"vía intravenosa","SC":"vía subcutánea","IM":"vía intramuscular",
    "c/8h":"cada 8 horas","c/12h":"cada 12 horas","c/24h":"cada 24 horas",
    "EPOC":"enfermedad pulmonar obstructiva crónica","SpO2":"saturación de oxígeno",
    "TAS":"tensión arterial sistólica","TAD":"tensión arterial diastólica",
    "AHF":"antecedentes heredofamiliares","APP":"antecedentes personales patológicos",
    "APNP":"antecedentes personales no patológicos","IMC":"índice de masa corporal"
};

function getLastWord(t){const w=t.split(" ");return w[w.length-1].toLowerCase();}
function getSuggestions(w){if(w.length<2)return[];return suggestionsDB.filter(i=>i.toLowerCase().includes(w)).slice(0,6);}

function setupAutocomplete() {
    const input=document.getElementById("diagnostico"), box=document.getElementById("suggestionsBox");
    if(!input||!box) return;
    input.removeEventListener("input",input._autocompleteHandler);
    input._autocompleteHandler=()=>{
        const s=getSuggestions(getLastWord(input.value)); box.innerHTML="";
        if(!s.length) return;
        s.forEach(sg=>{const d=document.createElement("div");d.className="suggestion-item";d.textContent=sg;d.onclick=()=>{applySuggestion(input,sg);box.innerHTML="";};box.appendChild(d);});
    };
    input.addEventListener("input",input._autocompleteHandler);
    document.addEventListener("click",e=>{if(!box.contains(e.target)&&e.target!==input)box.innerHTML="";});
}

function applySuggestion(input,s){const w=input.value.split(" ");w.pop();w.push(s);input.value=w.join(" ")+" ";input.focus();}

function highlightText(text){return text.split(" ").map(w=>{if(w===w.toUpperCase()&&w.length>=2&&w.length<=6&&/^[A-ZÁÉÍÓÚ]+$/.test(w)){return abbreviations[w]?`<span class="abbr-valid" title="${abbreviations[w]}">${w}</span>`:`<span class="abbr-invalid" title="Abreviatura no reconocida">${w}</span>`;}return w;}).join(" ");}

function setupAbbreviationDetection() {
    const input=document.getElementById("diagnostico"),preview=document.getElementById("diagnosticoPreview");
    if(!input||!preview) return;
    input.removeEventListener("input",input._abbrevHandler);
    input._abbrevHandler=()=>{const text=input.value;const has=/\b[A-ZÁÉÍÓÚ]{2,6}\b/.test(text);if(has&&text.length>0){preview.style.display="block";preview.innerHTML=`<span class="preview-label">Vista previa:</span> `+highlightText(text);}else preview.style.display="none";};
    input.addEventListener("input",input._abbrevHandler);
}

function expandAbbreviations(text,mode="patient"){if(!text)return"";return text.split(" ").map(w=>{if(abbreviations[w])return mode==="patient"?abbreviations[w]:`${abbreviations[w]} (${w})`;return w;}).join(" ");}

// =============================================
//  EXPORTAR PDF  (NOM-004-SSA3-2012) — Formato tablas
// =============================================
function exportPDF(type) {
    if (!currentConsultation || !currentPatient) return;
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "letter" });
    const pageW = 215.9, pageH = 279.4, margin = 12, contentW = pageW - margin * 2;
    let y = 0;
    const c = currentConsultation, p = currentPatient;
    const tipoNota = c.tipoNota || "historia";

    // ---- helpers ----
    function checkPage(needed = 12) {
        if (y + needed > pageH - 14) { doc.addPage(); y = margin; }
    }

    function drawHeader() {
        // Banda superior azul
        doc.setFillColor(15, 23, 42); doc.rect(0, 0, pageW, 18, "F");
        doc.setTextColor(255, 255, 255); doc.setFontSize(12); doc.setFont(undefined, "bold");
        doc.text("ClinData — Expediente Clínico Electrónico", margin, 11);
        doc.setFontSize(7.5); doc.setFont(undefined, "normal");
        doc.text("NOM-004-SSA3-2012", margin, 16);
        const versionLabel = type === "patient" ? "Copia para paciente" : "Copia médico / expediente";
        doc.text(versionLabel, pageW - margin, 11, { align: "right" });
        doc.text(new Date().toLocaleDateString("es-MX", { day: "2-digit", month: "long", year: "numeric" }), pageW - margin, 16, { align: "right" });
        y = 22;
    }

    function drawSectionTitle(title, color = [14, 165, 233]) {
        checkPage(10);
        doc.setFillColor(...color); doc.rect(margin, y, contentW, 6.5, "F");
        doc.setTextColor(255, 255, 255); doc.setFontSize(8.5); doc.setFont(undefined, "bold");
        doc.text(title.toUpperCase(), margin + 2, y + 4.5);
        doc.setTextColor(0, 0, 0);
        y += 6.5;
    }

    // Dibuja una tabla de 2 columnas: [[label, value], ...]
    function drawTable(rows, col1W = 52) {
        const col2W = contentW - col1W;
        rows.forEach(([label, value]) => {
            if (!value || value.toString().trim() === "" || value === "—") return;
            const valStr = expandAbbreviations(value.toString(), type);
            const lines = doc.splitTextToSize(valStr, col2W - 4);
            const rowH = Math.max(7, lines.length * 5 + 3);
            checkPage(rowH + 1);
            // Fondo alternado ya no se aplica, fondo blanco simple
            doc.setDrawColor(210, 210, 210); doc.setLineWidth(0.2);
            doc.rect(margin, y, col1W, rowH, "S");
            doc.rect(margin + col1W, y, col2W, rowH, "S");
            // Label
            doc.setFillColor(248, 250, 252); doc.rect(margin, y, col1W, rowH, "F");
            doc.setDrawColor(210, 210, 210); doc.rect(margin, y, col1W, rowH, "S");
            doc.setFontSize(7.5); doc.setFont(undefined, "bold"); doc.setTextColor(70, 90, 120);
            doc.text(label, margin + 2, y + 4.5);
            // Value
            doc.setFont(undefined, "normal"); doc.setTextColor(20, 20, 20); doc.setFontSize(8);
            lines.forEach((l, i) => doc.text(l, margin + col1W + 2, y + 4.5 + i * 5));
            y += rowH;
        });
        y += 2;
    }

    // Tabla de signos vitales en grid horizontal
    function drawVitalesGrid(vitales) {
        const cols = vitales.filter(v => v[1] && v[1] !== "—");
        if (!cols.length) return;
        const colW = contentW / Math.min(cols.length, 6);
        const rows = Math.ceil(cols.length / 6);
        for (let r = 0; r < rows; r++) {
            const rowCols = cols.slice(r * 6, r * 6 + 6);
            const cW = contentW / rowCols.length;
            checkPage(16);
            rowCols.forEach((v, i) => {
                const x = margin + i * cW;
                doc.setFillColor(240, 249, 255); doc.rect(x, y, cW, 14, "F");
                doc.setDrawColor(186, 230, 253); doc.rect(x, y, cW, 14, "S");
                doc.setFontSize(7); doc.setFont(undefined, "normal"); doc.setTextColor(100, 130, 160);
                doc.text(v[0], x + cW / 2, y + 4.5, { align: "center" });
                doc.setFontSize(10); doc.setFont(undefined, "bold"); doc.setTextColor(15, 23, 42);
                doc.text(v[1], x + cW / 2, y + 11, { align: "center" });
            });
            y += 15;
        }
        y += 2;
    }

    // Tabla medicamentos
    function drawMedsTable(meds) {
        if (!meds || !meds.length) return;
        checkPage(10);
        const headers = ["#", "Medicamento", "Concentración", "Dosis", "Vía", "Frecuencia", "Duración"];
        const widths = [8, 40, 28, 18, 14, 22, 22];
        // Encabezado
        doc.setFillColor(30, 64, 175);
        let x = margin;
        widths.forEach((w, i) => {
            doc.rect(x, y, w, 6.5, "F");
            doc.setDrawColor(255, 255, 255); doc.rect(x, y, w, 6.5, "S");
            doc.setTextColor(255, 255, 255); doc.setFontSize(7); doc.setFont(undefined, "bold");
            doc.text(headers[i], x + w / 2, y + 4.5, { align: "center" });
            x += w;
        });
        y += 6.5;
        meds.forEach((m, idx) => {
            const vals = [String(idx + 1), m.nombre || "", m.concentracion || "", m.dosis || "", m.via || "", m.frecuencia || "", m.duracion || ""];
            x = margin;
            const rowBg = idx % 2 === 0 ? [249, 250, 251] : [255, 255, 255];
            checkPage(7);
            widths.forEach((w, i) => {
                doc.setFillColor(...rowBg); doc.rect(x, y, w, 6.5, "F");
                doc.setDrawColor(210, 210, 210); doc.rect(x, y, w, 6.5, "S");
                doc.setTextColor(20, 20, 20); doc.setFontSize(7.5); doc.setFont(undefined, "normal");
                const txt = doc.splitTextToSize(vals[i], w - 2);
                doc.text(txt[0] || "", x + 1.5, y + 4.5);
                x += w;
            });
            y += 6.5;
        });
        y += 3;
    }

    // ---- BUILD PDF ----
    drawHeader();

    // Ficha de identificación
    drawSectionTitle("Ficha de Identificación del Paciente", [15, 23, 42]);
    drawTable([
        ["Nombre completo", p.name],
        ["Fecha de nacimiento", p.dob ? formatDate(p.dob) : "—"],
        ["Edad / Sexo", `${p.age} años / ${p.sex}`],
        ["Ocupación", p.occupation || "—"],
        ["Domicilio", p.address || "—"],
        ["Teléfono", p.phone || "—"],
        ["Correo electrónico", p.email || "—"],
        ["Contacto de emergencia", p.emergencyContact || "—"],
        ["Fecha de la consulta", formatDateFull(c.date)],
        ["Tipo de nota", tipoNota === "historia" ? "Historia Clínica / Nota de Ingreso" : tipoNota === "evolucion" ? "Nota Médica" : "Nota Inicial de Urgencias"],
        ["Elaboró", c.createdBy || "—"],
    ]);

    if (p.allergies) {
        checkPage(8);
        doc.setFillColor(254, 226, 226); doc.rect(margin, y, contentW, 7, "F");
        doc.setDrawColor(252, 165, 165); doc.rect(margin, y, contentW, 7, "S");
        doc.setTextColor(153, 27, 27); doc.setFontSize(8.5); doc.setFont(undefined, "bold");
        doc.text(`⚠  ALERGIAS: ${p.allergies}`, margin + 2, y + 4.8);
        doc.setTextColor(0, 0, 0); y += 8;
    }
    if (p.chronicConditions) {
        checkPage(8);
        doc.setFillColor(254, 243, 199); doc.rect(margin, y, contentW, 7, "F");
        doc.setDrawColor(253, 224, 71); doc.rect(margin, y, contentW, 7, "S");
        doc.setTextColor(120, 80, 0); doc.setFontSize(8); doc.setFont(undefined, "normal");
        doc.text(`Padecimientos crónicos: ${p.chronicConditions}`, margin + 2, y + 4.8);
        doc.setTextColor(0, 0, 0); y += 8;
    }

    // ---- Contenido por tipo de nota ----
    if (tipoNota === "historia") {
        drawSectionTitle("Antecedentes Heredofamiliares (AHF)", [30, 64, 175]);
        drawTable([
            ["Madre", c["hf-madre"]], ["Padre", c["hf-padre"]],
            ["Abuelo paterno", c["hf-abp"]], ["Abuela paterna", c["hf-abpa"]],
            ["Abuelo materno", c["hf-abm"]], ["Abuela materna", c["hf-abma"]],
            ["Hijos/as", c["hf-hijos"]], ["Hermanos/as", c["hf-herm"]],
            ["Otros", c["hf-otros"] || c.ahf],
        ]);

        drawSectionTitle("Antecedentes Personales No Patológicos (APNP)", [30, 64, 175]);
        drawTable([
            ["Tabaquismo", c.radio_tabaquismo + (c.tabaquismo_detalle ? ": " + c.tabaquismo_detalle : "")],
            ["Alcoholismo", c.radio_alcoholismo + (c.alcoholismo_detalle ? ": " + c.alcoholismo_detalle : "")],
            ["Toxicomanías", c.radio_toxicomanias + (c.toxicomanias_detalle ? ": " + c.toxicomanias_detalle : "")],
            ["Actividad física", c.radio_actfisica + (c.actfisica_detalle ? ": " + c.actfisica_detalle : "")],
            ["Ocupación", c["pnp-ocu"]], ["Escolaridad", c["pnp-esc"]], ["Estado civil", c["pnp-ec"]],
            ["Embarazos (G P C A)", c["pnp-emb"]], ["Anticonceptivo", c["pnp-mac"]],
            ["Vacunación", c["pnp-vac"]], ["Otros", c.apnp_otros],
        ]);

        drawSectionTitle("Antecedentes Personales Patológicos (APP)", [30, 64, 175]);
        drawTable([
            ["Enf. inflamatorias/infecciosas", c.app_enfermedades],
            ["Enf. degenerativas", c["pp-deg"]],
            ["Enf. neoplásicas", c["pp-neo"]],
            ["Cirugías/Hospitalizaciones", c.app_cirugias],
            ["Traumatismos", c.app_traumatismos],
            ["Alergias (APP)", c.app_alergias],
            ["Transfusiones", c.app_transfusiones],
            ["Enf. transmisión sexual", c["pp-ets"]],
            ["Medicamentos actuales", c.app_medicamentos],
        ]);

        drawSectionTitle("Padecimiento Actual", [30, 64, 175]);
        drawTable([
            ["Inicio y cronología", c.padecimiento_inicio],
            ["Síntomas principales", c.padecimiento_sintomas],
            ["Cardiovascular", c.sis_cardiovascular], ["Respiratorio", c.sis_respiratorio],
            ["Digestivo", c.sis_digestivo], ["Neurológico", c.sis_neurologico],
            ["Urinario", c.sis_urinario], ["Musculoesquelético", c.sis_musculoesqueletico],
            ["Piel y tegumentos", c.sis_piel], ["Endocrino", c.sis_endocrino],
            ["Genitorreproductivo", c.sis_genitoreproductivo], ["Psiquiátrico", c.sis_psiquiatrico],
        ]);

        drawSectionTitle("Exploración Física — Signos Vitales y Somatometría", [14, 116, 144]);
        drawVitalesGrid([
            ["T.A.", c.sv_tas && c.sv_tad ? `${c.sv_tas}/${c.sv_tad}` : "—"],
            ["FC (lpm)", c.sv_fc || "—"], ["FR (rpm)", c.sv_fr || "—"],
            ["Temp (°C)", c.sv_temp || "—"], ["SpO₂ (%)", c.sv_spo2 || "—"],
            ["Glucemia", c.sv_glucemia || "—"], ["Peso (kg)", c.sv_peso || "—"],
            ["Talla (cm)", c.sv_talla || "—"], ["IMC", c.sv_imc || "—"],
            ["Dolor (0-10)", c.sv_dolor || "—"],
        ]);
        drawTable([["Habitus exterior", c.sv_habitus]]);

        drawSectionTitle("Exploración por Segmentos", [14, 116, 144]);
        drawTable([
            ["Cabeza y cuello", c.exp_cabeza], ["Tórax y cardiopulmonar", c.exp_torax],
            ["Abdomen", c.exp_abdomen], ["Extremidades", c.exp_extremidades],
            ["Neurológico", c.exp_neurologico], ["Genitourinario", c.exp_genitourinario],
            ["Otros hallazgos", c.exp_otros],
        ]);

        drawSectionTitle("Estudios de Laboratorio y Gabinete", [14, 116, 144]);
        drawTable([
            ["Estudios previos", c.estudios_previos],
            ["Imagen / Gabinete", c.estudios_imagen],
            ["Estudios solicitados", c.estudios_solicitados],
        ]);

        drawSectionTitle("Diagnóstico y Pronóstico", [22, 163, 74]);
        drawTable([
            ["Diagnóstico principal", c.diagnostico],
            ["Diagnósticos secundarios / diferenciales", c.diagnostico_secundario],
            ["Pronóstico", (c.pronostico_radio ? c.pronostico_radio + ": " : "") + (c.pronostico_detalle || "")],
        ]);

        drawSectionTitle("Plan de Tratamiento", [234, 88, 12]);
        const meds = c.medicamentos || [];
        if (meds.length) {
            checkPage(14); drawMedsTable(meds);
        }
        drawTable([
            ["Tratamiento (texto libre)", c.tratamiento],
            ["Reposo y actividad", c.indicaciones_reposo],
            ["Dieta", c.indicaciones_dieta],
            ["Cita de seguimiento", c.indicaciones_cita],
            ["Referencia / Interconsulta", c.indicaciones_referencia],
        ]);

        if (c.notaImportante || c.evolucion_nota) {
            drawSectionTitle("Notas del Médico", [220, 38, 38]);
            drawTable([
                ["Nota importante", c.notaImportante],
                ["Nota de evolución", c.evolucion_nota],
            ]);
        }

    } else if (tipoNota === "evolucion") {
        drawSectionTitle("Nota Médica", [30, 64, 175]);
        drawTable([["Evolución del cuadro clínico", c.evolucion_clinica]]);

        if (c.evol_fc || c.evol_ta) {
            drawSectionTitle("Signos Vitales", [14, 116, 144]);
            drawVitalesGrid([
                ["T.A.", c.evol_ta || "—"], ["FC (lpm)", c.evol_fc || "—"],
                ["FR (rpm)", c.evol_fr || "—"], ["Temp (°C)", c.evol_temp || "—"],
                ["SpO₂ (%)", c.evol_spo2 || "—"], ["Peso (kg)", c.evol_peso || "—"],
            ]);
        }

        drawSectionTitle("Resultados y Diagnóstico", [22, 163, 74]);
        drawTable([
            ["Nuevos resultados de estudios", c.evolucion_resultados],
            ["Diagnóstico actualizado", c.evolucion_diagnostico],
        ]);

        drawSectionTitle("Tratamiento Actualizado", [234, 88, 12]);
        drawTable([["Indicaciones y cambios", c.evolucion_tratamiento]]);

        if (c.evolucion_nota_imp || c.evolucion_clinica) {
            drawSectionTitle("Notas del Médico", [220, 38, 38]);
            drawTable([
                ["Nota importante", c.evolucion_nota_imp],
                ["Nota de evolución", c.evolucion_clinica],
            ]);
        }

    } else if (tipoNota === "urgencias") {
        drawSectionTitle("Signos Vitales al Ingreso a Urgencias", [220, 38, 38]);
        drawVitalesGrid([
            ["T.A.", c.urg_tas && c.urg_tad ? `${c.urg_tas}/${c.urg_tad}` : "—"],
            ["FC (lpm)", c.urg_fc || "—"], ["FR (rpm)", c.urg_fr || "—"],
            ["Temp (°C)", c.urg_temp || "—"], ["SpO₂ (%)", c.urg_spo2 || "—"],
            ["Glucemia", c.urg_glucemia || "—"], ["Glasgow", c.urg_glasgow || "—"],
        ]);

        drawSectionTitle("Evaluación Inicial", [30, 64, 175]);
        drawTable([
            ["Motivo de atención en urgencias", c.urg_motivo],
            ["Interrogatorio y exploración", c.urg_exploracion],
            ["Resultados de estudios iniciales", c.urg_estudios],
            ["Diagnóstico en urgencias", c.urg_diagnostico],
            ["Tratamiento y pronóstico", c.urg_tratamiento],
            ["Destino del paciente", (c.destino_urg || "") + (c.urg_destino_detalle ? ": " + c.urg_destino_detalle : "")],
        ]);
    }

    // Firma
    if (c.firma_medico && c.firma_fecha) {
        checkPage(22);
        drawSectionTitle("Autoría y Firma Electrónica", [15, 23, 42]);
        drawTable([
            ["Médico responsable", c.firma_medico],
            ["Cédula profesional", c.firma_cedula || "—"],
            ["Tipo de firma", c.firma_tipo || "electrónica"],
            ["Fecha y hora de firma", c.firma_fecha],
        ]);
    }

    // Pie de página
    const pages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
        doc.setPage(i);
        doc.setFillColor(15, 23, 42); doc.rect(0, pageH - 10, pageW, 10, "F");
        doc.setFontSize(7); doc.setTextColor(180, 200, 220); doc.setFont(undefined, "normal");
        doc.text(`ClinData · NOM-004-SSA3-2012 · ${new Date().toLocaleDateString("es-MX")} · Pág ${i}/${pages}`, pageW / 2, pageH - 4, { align: "center" });
    }

    doc.save(`expediente_${p.name.replace(/\s+/g, "_")}_${tipoNota}_${type}.pdf`);
}

// =============================================
//  UTILIDADES
// =============================================
function formatDate(iso){if(!iso)return"—";const d=new Date(iso);return d.toLocaleDateString("es-MX",{day:"2-digit",month:"short",year:"numeric"});}
function formatDateFull(iso){if(!iso)return"—";const d=new Date(iso);return d.toLocaleDateString("es-MX",{weekday:"short",day:"2-digit",month:"long",year:"numeric"});}
function formatTime(iso){if(!iso)return"—";const d=new Date(iso);return d.toLocaleTimeString("es-MX",{hour:"2-digit",minute:"2-digit"});}
function showToast(message,type="info"){const ex=document.getElementById("toast");if(ex)ex.remove();const t=document.createElement("div");t.id="toast";t.className=`toast toast-${type}`;t.textContent=message;document.body.appendChild(t);setTimeout(()=>t.classList.add("toast-show"),10);setTimeout(()=>{t.classList.remove("toast-show");setTimeout(()=>t.remove(),300);},3000);}

// =============================================
//  COLLAPSIBLE SECTIONS
// =============================================
function initializeCollapsibleSections() {
    const collapsedStates = JSON.parse(localStorage.getItem("cd_collapsed_sections") || "{}");
    const sections = document.querySelectorAll(".record-section-card");
    let sectionIndex = 0;
    
    sections.forEach((section) => {
        const sectionId = `sec_${sectionIndex++}`;
        const title = section.querySelector(".record-section-title");
        if (!title || title.querySelector(".record-section-collapse-btn")) return; // Ya inicializado
        
        // Crear botón de collapse
        const btn = document.createElement("button");
        btn.className = "record-section-collapse-btn";
        btn.type = "button";
        btn.setAttribute("data-section-id", sectionId);
        btn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            section.classList.toggle("collapsed");
            collapsedStates[sectionId] = section.classList.contains("collapsed");
            localStorage.setItem("cd_collapsed_sections", JSON.stringify(collapsedStates));
        };
        
        title.appendChild(btn);
        
        // Envolver contenido después del título en una clase record-section-body
        if (!section.querySelector(".record-section-body")) {
            const body = document.createElement("div");
            body.className = "record-section-body";
            const children = Array.from(section.children);
            children.forEach(child => {
                if (child !== title) {
                    body.appendChild(child);
                }
            });
            section.appendChild(body);
        }
        
        // Restaurar estado guardado
        if (collapsedStates[sectionId]) {
            section.classList.add("collapsed");
        }
    });
}

// Inicializar cuando se renderiza el expediente
const _origRenderMedicalRecord = window.renderMedicalRecord || function() {};
window.renderMedicalRecord = function() {
    const result = _origRenderMedicalRecord.apply(this, arguments);
    setTimeout(() => initializeCollapsibleSections(), 50);
    return result;
};