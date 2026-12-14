import type {
  AuditFindingClass,
  AuditStatus,
  CapaSourceType,
  InvestigationStatus,
  IsolationEnergy,
  IsolationPointStatus,
  Locale,
  PermitStatus,
  SimopsDecision,
} from '@qhse/shared';

/** The documents the API prints (lot P2-16; training attestation, lot P3-03). */
/** Records with a history, printed the same way. */
export const PDF_RECORDS = ['incident', 'investigation', 'capa'] as const;
export type PdfRecordKind = (typeof PDF_RECORDS)[number];
/**
 * Also printed: a work permit (lot P3-06), an audit report (lot P3-09), a sheet of
 * equipment labels (lot P4-04), a waste removal manifest (lot P4-06) and a spill record
 * (lot P4-07), their content
 * and access tested with their module.
 */
export const PDF_DOCUMENTS = [
  ...PDF_RECORDS,
  'permit',
  'trainingAttestation',
  'audit',
  'equipmentLabels',
  'wasteManifest',
  'spill',
] as const;
export type PdfDocumentKind = (typeof PDF_DOCUMENTS)[number];

/**
 * What a printed document writes in each language: the frame of every document, then
 * the words of each one. Statuses of incidents and actions come from `EXPORT_LABELS`
 * (the same words as the lists and their exports). History labels are keyed by the
 * event of the audit log (`incident.submitted` → `submitted`); an event without a label
 * is printed with the generic `historyEvent`.
 */
export interface PdfLabels {
  titles: Record<PdfDocumentKind, string>;
  /** File name, without number nor extension. */
  files: Record<PdfDocumentKind, string>;
  frame: {
    /** `{{status}}`. */
    status: string;
    /** `{{date}}`: when the document was generated. */
    statusAt: string;
    generatedAt: string;
    generatedBy: string;
    /** `{{page}}`, `{{pages}}`. */
    page: string;
    demo: string;
    empty: string;
    none: string;
    history: string;
    historyEvent: string;
    historySystem: string;
    /** `{{reason}}`. */
    historyReason: string;
    /** `{{from}}`, `{{to}}`. */
    historyTransition: string;
    yes: string;
    no: string;
  };
  incident: {
    declaration: string;
    company: string;
    site: string;
    occurredAt: string;
    eventType: string;
    severity: string;
    title: string;
    description: string;
    location: string;
    reportedBy: string;
    submittedAt: string;
    qualification: string;
    notQualified: string;
    confirmedType: string;
    actualSeverity: string;
    potentialSeverity: string;
    qualifiedBy: string;
    qualifiedAt: string;
    investigation: string;
    noInvestigation: string;
    history: Record<string, string>;
  };
  investigation: {
    statuses: Record<InvestigationStatus, string>;
    incident: string;
    incidentNumber: string;
    site: string;
    occurredAt: string;
    incidentTitle: string;
    description: string;
    team: string;
    lead: string;
    members: string;
    timeline: string;
    immediateCauses: string;
    rootCauses: string;
    conclusions: string;
    approval: string;
    submittedAt: string;
    approvedAt: string;
    approvedBy: string;
    notApproved: string;
    history: Record<string, string>;
  };
  capa: {
    action: string;
    type: string;
    priority: string;
    title: string;
    description: string;
    company: string;
    site: string;
    source: string;
    sourceTypes: Record<CapaSourceType, string>;
    standalone: string;
    owner: string;
    dueDate: string;
    overdue: string;
    createdBy: string;
    createdAt: string;
    follow: string;
    startedAt: string;
    completedAt: string;
    verification: string;
    verifiedBy: string;
    closedAt: string;
    evidence: string;
    evidenceRequired: string;
    verificationRequired: string;
    history: Record<string, string>;
  };
  permit: {
    permit: string;
    type: string;
    /** `{{number}}`. */
    typeVersion: string;
    company: string;
    site: string;
    location: string;
    description: string;
    startsAt: string;
    endsAt: string;
    responsible: string;
    workers: string;
    taskAnalysis: string;
    inspection: string;
    extensions: string;
    requestedBy: string;
    createdAt: string;
    approvals: string;
    /** `{{number}}`. */
    step: string;
    noApproval: string;
    follow: string;
    submittedAt: string;
    approvedAt: string;
    activatedAt: string;
    completedAt: string;
    closedAt: string;
    statuses: Record<PermitStatus, string>;
    lockout: string;
    lockoutRequired: string;
    lockoutOptional: string;
    noPoint: string;
    /** `{{position}}`. */
    point: string;
    /** `{{number}}`. */
    lock: string;
    /** `{{email}}`, `{{date}}`. */
    appliedBy: string;
    verifiedBy: string;
    removedBy: string;
    energies: Record<IsolationEnergy, string>;
    pointStatuses: Record<IsolationPointStatus, string>;
    zone: string;
    simops: string;
    noOverlap: string;
    /** `{{location}}`, `{{start}}`, `{{end}}`. */
    overlapPeriod: string;
    undecided: string;
    decisions: Record<SimopsDecision, string>;
    /** `{{email}}`, `{{date}}`, `{{reason}}`. */
    decidedBy: string;
    history: Record<string, string>;
  };
  trainingAttestation: {
    attestation: string;
    /** `{{name}}`, `{{course}}`. */
    statement: string;
    person: string;
    personNumber: string;
    course: string;
    courseCode: string;
    site: string;
    period: string;
    /** `{{from}}`, `{{to}}`. */
    periodValue: string;
    trainer: string;
    result: string;
    passed: string;
    qualification: string;
    qualificationValue: string;
    expiresOn: string;
    noExpiry: string;
    validation: string;
    validatedAt: string;
    validatedBy: string;
    statuses: Record<'PLANNED' | 'VALIDATED' | 'CANCELLED', string>;
  };
  audit: {
    audit: string;
    title: string;
    company: string;
    site: string;
    plannedDate: string;
    scope: string;
    grid: string;
    /** `{{number}}`. */
    gridVersion: string;
    team: string;
    lead: string;
    members: string;
    createdBy: string;
    follow: string;
    startedAt: string;
    completedAt: string;
    closedAt: string;
    cancelledAt: string;
    findings: string;
    noFinding: string;
    general: string;
    /** `{{section}}`, `{{point}}`. */
    onPoint: string;
    /** `{{requirement}}`. */
    requirement: string;
    /** `{{email}}`, `{{date}}`. */
    recordedBy: string;
    withdrawn: string;
    classes: Record<AuditFindingClass, string>;
    summary: string;
    /** `{{class}}`, `{{count}}`. */
    classCount: string;
    conclusion: string;
    noConclusion: string;
    statuses: Record<AuditStatus, string>;
    history: Record<string, string>;
  };
  equipmentLabels: {
    /** Printed on each label of a demonstration tenant. */
    demo: string;
    /** Under the QR code: the page opens after signing in. */
    scan: string;
  };
  wasteManifest: {
    removal: string;
    company: string;
    site: string;
    wasteType: string;
    hazardous: string;
    collector: string;
    carrier: string;
    destination: string;
    plannedRoute: string;
    notes: string;
    createdBy: string;
    lots: string;
    noLot: string;
    /** `{{quantity}}`, `{{date}}`, `{{location}}`. */
    lotLine: string;
    total: string;
    removedOn: string;
    reception: string;
    receivedOn: string;
    receivedQuantity: string;
    actualRoute: string;
    discrepancy: string;
    receiptFiles: string;
    notReceived: string;
    units: Record<'KG' | 'T' | 'L' | 'M3', string>;
    statuses: Record<'DRAFT' | 'REMOVED' | 'RECEIVED' | 'CLOSED' | 'CANCELLED', string>;
    history: Record<string, string>;
  };
  spill: {
    spill: string;
    company: string;
    site: string;
    occurredAt: string;
    product: string;
    estimatedQuantity: string;
    media: string;
    location: string;
    description: string;
    incident: string;
    incidentHidden: string;
    createdBy: string;
    response: string;
    containmentMeasures: string;
    cleanupMeasures: string;
    recoveredQuantity: string;
    photos: string;
    units: Record<'L' | 'M3' | 'KG' | 'T', string>;
    mediaNames: Record<'SOIL' | 'FRESHWATER' | 'SEA', string>;
    statuses: Record<'DECLARED' | 'CONTAINED' | 'CLEANED' | 'CLOSED', string>;
    history: Record<string, string>;
  };
}

export const PDF_LABELS: Record<Locale, PdfLabels> = {
  fr: {
    titles: {
      incident: 'Fiche d’incident',
      investigation: 'Rapport d’enquête',
      capa: 'Fiche d’action',
      permit: 'Permis de travail',
      trainingAttestation: 'Attestation de formation',
      audit: 'Rapport d’audit',
      equipmentLabels: 'Étiquettes d’équipements',
      wasteManifest: 'Bordereau d’enlèvement de déchets',
      spill: 'Fiche de déversement',
    },
    files: {
      incident: 'incident',
      investigation: 'enquete',
      capa: 'action',
      permit: 'permis',
      trainingAttestation: 'attestation',
      audit: 'audit',
      equipmentLabels: 'etiquettes',
      wasteManifest: 'bordereau-dechets',
      spill: 'deversement',
    },
    frame: {
      status: 'Statut : {{status}}',
      statusAt: 'au {{date}}',
      generatedAt: 'Généré le',
      generatedBy: 'Généré par',
      page: 'Page {{page}} / {{pages}}',
      demo: 'DÉMO — données de démonstration, sans valeur réelle',
      empty: '—',
      none: 'Aucun',
      history: 'Historique',
      historyEvent: 'Événement',
      historySystem: 'Système',
      historyReason: 'Motif : {{reason}}',
      historyTransition: '{{from}} vers {{to}}',
      yes: 'Oui',
      no: 'Non',
    },
    incident: {
      declaration: 'Déclaration',
      company: 'Entreprise',
      site: 'Site',
      occurredAt: 'Survenu le',
      eventType: 'Type d’événement déclaré',
      severity: 'Gravité déclarée',
      title: 'Titre',
      description: 'Description',
      location: 'Lieu précis',
      reportedBy: 'Déclaré par',
      submittedAt: 'Soumis le',
      qualification: 'Qualification',
      notQualified: 'Pas encore qualifié.',
      confirmedType: 'Type d’événement confirmé',
      actualSeverity: 'Gravité réelle',
      potentialSeverity: 'Gravité potentielle',
      qualifiedBy: 'Qualifié par',
      qualifiedAt: 'Qualifié le',
      investigation: 'Enquête',
      noInvestigation: 'Aucune enquête n’est ouverte sur cet incident.',
      history: {
        created: 'Brouillon créé',
        submitted: 'Déclaration soumise',
        review_started: 'Pris en charge',
        qualified: 'Qualification enregistrée',
        rejected: 'Rejeté',
        investigation_started: 'Enquête ouverte',
        closure_proposed: 'Clôture proposée',
        sent_back: 'Renvoyé en traitement',
        closed: 'Clôturé',
        reopened: 'Rouvert',
        attachment_added: 'Pièce jointe ajoutée',
        attachment_removed: 'Pièce jointe retirée',
        attachment_download_link_issued: 'Pièce jointe téléchargée',
        pdf_generated: 'Fiche PDF générée',
      },
    },
    investigation: {
      statuses: { IN_PROGRESS: 'En cours', SUBMITTED: 'Soumise', APPROVED: 'Approuvée' },
      incident: 'Incident',
      incidentNumber: 'Numéro de l’incident',
      site: 'Site',
      occurredAt: 'Survenu le',
      incidentTitle: 'Titre',
      description: 'Description',
      team: 'Équipe',
      lead: 'Responsable de l’enquête',
      members: 'Membres',
      timeline: 'Chronologie',
      immediateCauses: 'Causes immédiates',
      rootCauses: 'Causes profondes',
      conclusions: 'Conclusions',
      approval: 'Approbation',
      submittedAt: 'Soumise le',
      approvedAt: 'Approuvée le',
      approvedBy: 'Approuvée par',
      notApproved: 'Pas encore approuvée.',
      history: {
        opened: 'Enquête ouverte',
        team_changed: 'Équipe modifiée',
        updated: 'Analyse modifiée',
        submitted: 'Enquête soumise',
        approved: 'Enquête approuvée',
        returned: 'Enquête renvoyée à l’équipe',
        pdf_generated: 'Rapport PDF généré',
      },
    },
    capa: {
      action: 'Action',
      type: 'Type',
      priority: 'Priorité',
      title: 'Titre',
      description: 'Description',
      company: 'Entreprise',
      site: 'Site',
      source: 'Origine',
      sourceTypes: {
        INCIDENT: 'Incident',
        RISK: 'Risque',
        INSPECTION_FINDING: 'Constat d’inspection',
        AUDIT_FINDING: 'Constat d’audit',
        EQUIPMENT_CHECK: 'Contrôle d’équipement',
        SPILL: 'Déversement',
        EMISSION_READING: 'Relevé d’émission',
      },
      standalone: 'Action autonome',
      owner: 'Responsable',
      dueDate: 'Échéance',
      overdue: 'En retard',
      createdBy: 'Créée par',
      createdAt: 'Créée le',
      follow: 'Suivi',
      startedAt: 'Démarrée le',
      completedAt: 'Déclarée réalisée le',
      verification: 'Vérification d’efficacité',
      verifiedBy: 'Vérifiée par',
      closedAt: 'Clôturée le',
      evidence: 'Preuves actives',
      evidenceRequired: 'Preuve exigée',
      verificationRequired: 'Vérification exigée',
      history: {
        created: 'Action créée',
        updated: 'Description modifiée',
        reassigned: 'Responsable ou échéance changés',
        started: 'Action démarrée',
        completed: 'Action déclarée réalisée',
        verified_effective: 'Vérifiée : efficace',
        verified_ineffective: 'Vérifiée : inefficace, renvoyée en traitement',
        closed: 'Action clôturée',
        cancelled: 'Action annulée',
        reopened: 'Action rouverte',
        evidence_added: 'Preuve ajoutée',
        evidence_removed: 'Preuve retirée',
        evidence_download_link_issued: 'Preuve téléchargée',
        pdf_generated: 'Fiche PDF générée',
      },
    },
    permit: {
      permit: 'Permis',
      type: 'Type de permis',
      typeVersion: 'version {{number}}',
      company: 'Entreprise',
      site: 'Site',
      location: 'Lieu',
      description: 'Travaux',
      startsAt: 'Début prévu',
      endsAt: 'Fin prévue',
      responsible: 'Responsable des travaux',
      workers: 'Exécutants',
      taskAnalysis: 'Analyse de tâche',
      inspection: 'Inspection avant activation',
      extensions: 'Prolongations',
      requestedBy: 'Demandé par',
      createdAt: 'Créé le',
      approvals: 'Approbations',
      step: 'Étape {{number}}',
      noApproval: 'Aucune approbation',
      follow: 'Suivi',
      submittedAt: 'Soumis le',
      approvedAt: 'Approuvé le',
      activatedAt: 'Activé le',
      completedAt: 'Terminé le',
      closedAt: 'Clôturé le',
      statuses: {
        DRAFT: 'Brouillon',
        SUBMITTED: 'En revue',
        APPROVED: 'Approuvé',
        ACTIVE: 'Actif',
        SUSPENDED: 'Suspendu',
        COMPLETED: 'Terminé',
        CLOSED: 'Clôturé',
        REJECTED: 'Rejeté',
        EXPIRED: 'Expiré',
      },
      lockout: 'Consignation',
      lockoutRequired: 'Le type exige une consignation vérifiée avant l’activation.',
      lockoutOptional: 'Le type n’exige pas de consignation.',
      noPoint: 'Aucun point de consignation',
      point: 'Point {{position}}',
      lock: 'cadenas {{number}}',
      appliedBy: 'posé par {{email}} le {{date}}',
      verifiedBy: 'vérifié par {{email}} le {{date}}',
      removedBy: 'retiré par {{email}} le {{date}}',
      energies: {
        ELECTRICAL: 'électrique',
        MECHANICAL: 'mécanique',
        HYDRAULIC: 'hydraulique',
        PNEUMATIC: 'pneumatique',
        THERMAL: 'thermique',
        CHEMICAL: 'chimique',
        GRAVITY: 'gravité',
        OTHER: 'autre',
      },
      pointStatuses: {
        PLANNED: 'Prévu',
        APPLIED: 'Posé',
        VERIFIED: 'Vérifié',
        REMOVED: 'Retiré',
        CANCELLED: 'Annulé',
      },
      zone: 'Zone de travail',
      simops: 'Coactivité',
      noOverlap: 'Aucun autre permis de la zone sur cette période',
      overlapPeriod: '{{location}}, du {{start}} au {{end}}',
      undecided: 'sans décision',
      decisions: { ACCEPTED: 'acceptée', REFUSED: 'refusée' },
      decidedBy: 'par {{email}} le {{date}} : {{reason}}',
      history: {
        created: 'Permis créé',
        updated: 'Brouillon modifié',
        submitted: 'Permis soumis',
        approval_recorded: 'Approbation enregistrée',
        approved: 'Permis approuvé',
        rejected: 'Permis rejeté',
        activated: 'Permis activé',
        suspended: 'Permis suspendu',
        resumed: 'Permis repris',
        extended: 'Permis prolongé',
        completed: 'Travaux terminés',
        closed: 'Permis clôturé',
        pdf_generated: 'Fiche PDF générée',
        isolation_added: 'Point de consignation ajouté',
        isolation_updated: 'Point de consignation modifié',
        isolation_applied: 'Consignation posée',
        isolation_verified: 'Consignation vérifiée',
        isolation_removed: 'Consignation retirée',
        isolation_cancelled: 'Point de consignation annulé',
        simops_accepted: 'Coactivité acceptée',
        simops_refused: 'Coactivité refusée',
      },
    },
    trainingAttestation: {
      attestation: 'Attestation',
      statement: '{{name}} a suivi et réussi la formation « {{course}} ».',
      person: 'Intervenant',
      personNumber: 'Numéro',
      course: 'Formation',
      courseCode: 'Code',
      site: 'Site',
      period: 'Dates',
      periodValue: 'du {{from}} au {{to}}',
      trainer: 'Formateur',
      result: 'Résultat',
      passed: 'Reçu',
      qualification: 'Habilitation délivrée',
      qualificationValue: '{{type}}, obtenue le {{from}}',
      expiresOn: 'Valable jusqu’au',
      noExpiry: 'Sans échéance',
      validation: 'Validation',
      validatedAt: 'Session validée le',
      validatedBy: 'Validée par',
      statuses: { PLANNED: 'Planifiée', VALIDATED: 'Validée', CANCELLED: 'Annulée' },
    },
    audit: {
      audit: 'Audit',
      title: 'Titre',
      company: 'Entreprise',
      site: 'Site audité',
      plannedDate: 'Date prévue',
      scope: 'Périmètre',
      grid: 'Grille',
      gridVersion: 'version {{number}}',
      team: 'Équipe d’audit',
      lead: 'Responsable d’audit',
      members: 'Membres',
      createdBy: 'Planifié par',
      follow: 'Suivi',
      startedAt: 'Démarré le',
      completedAt: 'Terminé le',
      closedAt: 'Clôturé le',
      cancelledAt: 'Annulé le',
      findings: 'Constats',
      noFinding: 'Aucun constat',
      general: 'Constat général',
      onPoint: 'Section {{section}}, point {{point}}',
      requirement: 'Exigence : {{requirement}}',
      recordedBy: 'Relevé par {{email}} le {{date}}',
      withdrawn: 'Retiré',
      classes: {
        MAJOR_NONCONFORMITY: 'Écart majeur',
        MINOR_NONCONFORMITY: 'Écart mineur',
        OBSERVATION: 'Observation',
        STRENGTH: 'Point fort',
      },
      summary: 'Synthèse',
      classCount: '{{class}} : {{count}}',
      conclusion: 'Conclusion',
      noConclusion: 'Pas encore de conclusion',
      statuses: {
        PLANNED: 'Planifié',
        IN_PROGRESS: 'En cours',
        COMPLETED: 'Terminé',
        CLOSED: 'Clôturé',
        CANCELLED: 'Annulé',
      },
      history: {
        created: 'Audit planifié',
        updated: 'Plan modifié',
        started: 'Audit démarré',
        completed: 'Audit terminé',
        closed: 'Audit clôturé',
        cancelled: 'Audit annulé',
        conclusion_saved: 'Conclusion enregistrée',
        finding_recorded: 'Constat relevé',
        finding_updated: 'Constat modifié',
        finding_withdrawn: 'Constat retiré',
        pdf_generated: 'Rapport PDF généré',
      },
    },
    equipmentLabels: {
      demo: 'DÉMO',
      scan: 'Scanner, puis se connecter',
    },
    wasteManifest: {
      removal: 'Enlèvement',
      company: 'Entreprise',
      site: 'Site',
      wasteType: 'Type de déchet',
      hazardous: 'Dangereux',
      collector: 'Collecteur',
      carrier: 'Transporteur',
      destination: 'Destination',
      plannedRoute: 'Filière prévue',
      notes: 'Observations',
      createdBy: 'Préparé par',
      lots: 'Lots enlevés',
      noLot: 'Aucun lot',
      lotLine: '{{quantity}}, produit le {{date}}, stocké : {{location}}',
      total: 'Quantité totale',
      removedOn: 'Enlevé le',
      reception: 'Réception',
      receivedOn: 'Réceptionné le',
      receivedQuantity: 'Quantité reçue',
      actualRoute: 'Filière effective',
      discrepancy: 'Motif de l’écart',
      receiptFiles: 'Justificatifs',
      notReceived: 'Pas encore réceptionné',
      units: { KG: 'kg', T: 't', L: 'L', M3: 'm³' },
      statuses: {
        DRAFT: 'Brouillon',
        REMOVED: 'Enlevé',
        RECEIVED: 'Réceptionné',
        CLOSED: 'Clôturé',
        CANCELLED: 'Annulé',
      },
      history: {
        created: 'Bordereau créé',
        updated: 'Bordereau modifié',
        lots_changed: 'Lots modifiés',
        removed: 'Déchets enlevés',
        receipt_recorded: 'Réception enregistrée',
        receipt_file_added: 'Justificatif ajouté',
        receipt_file_link_issued: 'Justificatif téléchargé',
        received: 'Bordereau réceptionné',
        closed: 'Bordereau clôturé',
        cancelled: 'Bordereau annulé',
        pdf_generated: 'Fiche PDF générée',
      },
    },
    spill: {
      spill: 'Déversement',
      company: 'Entreprise',
      site: 'Site',
      occurredAt: 'Survenu le',
      product: 'Produit',
      estimatedQuantity: 'Quantité estimée',
      media: 'Milieux touchés',
      location: 'Emplacement',
      description: 'Description',
      incident: 'Incident lié',
      incidentHidden: 'Incident hors de votre périmètre',
      createdBy: 'Déclaré par',
      response: 'Réponse',
      containmentMeasures: 'Mesures de confinement',
      cleanupMeasures: 'Mesures de nettoyage',
      recoveredQuantity: 'Quantité récupérée',
      photos: 'Photos et documents',
      units: { L: 'L', M3: 'm³', KG: 'kg', T: 't' },
      mediaNames: { SOIL: 'Sol', FRESHWATER: 'Eau douce', SEA: 'Mer' },
      statuses: {
        DECLARED: 'Déclaré',
        CONTAINED: 'Confiné',
        CLEANED: 'Nettoyé',
        CLOSED: 'Clôturé',
      },
      history: {
        declared: 'Déversement déclaré',
        updated: 'Déversement modifié',
        contained: 'Déversement confiné',
        cleaned: 'Déversement nettoyé',
        closed: 'Déversement clôturé',
        returned: 'Étape renvoyée',
        photo_added: 'Photo ajoutée',
        photo_removed: 'Photo retirée',
        photo_download_link_issued: 'Photo téléchargée',
        pdf_generated: 'Fiche PDF générée',
      },
    },
  },
  en: {
    titles: {
      incident: 'Incident record',
      investigation: 'Investigation report',
      capa: 'Action record',
      permit: 'Permit to work',
      trainingAttestation: 'Training attestation',
      audit: 'Audit report',
      equipmentLabels: 'Equipment labels',
      wasteManifest: 'Waste removal manifest',
      spill: 'Spill record',
    },
    files: {
      incident: 'incident',
      investigation: 'investigation',
      capa: 'action',
      permit: 'permit',
      trainingAttestation: 'training-attestation',
      audit: 'audit',
      equipmentLabels: 'labels',
      wasteManifest: 'waste-manifest',
      spill: 'spill',
    },
    frame: {
      status: 'Status: {{status}}',
      statusAt: 'as of {{date}}',
      generatedAt: 'Generated at',
      generatedBy: 'Generated by',
      page: 'Page {{page}} of {{pages}}',
      demo: 'DEMO — demonstration data, of no real value',
      empty: '—',
      none: 'None',
      history: 'History',
      historyEvent: 'Event',
      historySystem: 'System',
      historyReason: 'Reason: {{reason}}',
      historyTransition: '{{from}} to {{to}}',
      yes: 'Yes',
      no: 'No',
    },
    incident: {
      declaration: 'Report',
      company: 'Company',
      site: 'Site',
      occurredAt: 'Occurred at',
      eventType: 'Reported event type',
      severity: 'Reported severity',
      title: 'Title',
      description: 'Description',
      location: 'Exact location',
      reportedBy: 'Reported by',
      submittedAt: 'Submitted at',
      qualification: 'Qualification',
      notQualified: 'Not qualified yet.',
      confirmedType: 'Confirmed event type',
      actualSeverity: 'Actual severity',
      potentialSeverity: 'Potential severity',
      qualifiedBy: 'Qualified by',
      qualifiedAt: 'Qualified at',
      investigation: 'Investigation',
      noInvestigation: 'No investigation is open on this incident.',
      history: {
        created: 'Draft created',
        submitted: 'Report submitted',
        review_started: 'Taken in charge',
        qualified: 'Qualification recorded',
        rejected: 'Rejected',
        investigation_started: 'Investigation opened',
        closure_proposed: 'Closure proposed',
        sent_back: 'Sent back for review',
        closed: 'Closed',
        reopened: 'Reopened',
        attachment_added: 'Attachment added',
        attachment_removed: 'Attachment removed',
        attachment_download_link_issued: 'Attachment downloaded',
        pdf_generated: 'PDF record generated',
      },
    },
    investigation: {
      statuses: { IN_PROGRESS: 'In progress', SUBMITTED: 'Submitted', APPROVED: 'Approved' },
      incident: 'Incident',
      incidentNumber: 'Incident number',
      site: 'Site',
      occurredAt: 'Occurred at',
      incidentTitle: 'Title',
      description: 'Description',
      team: 'Team',
      lead: 'Investigation lead',
      members: 'Members',
      timeline: 'Timeline',
      immediateCauses: 'Immediate causes',
      rootCauses: 'Root causes',
      conclusions: 'Conclusions',
      approval: 'Approval',
      submittedAt: 'Submitted at',
      approvedAt: 'Approved at',
      approvedBy: 'Approved by',
      notApproved: 'Not approved yet.',
      history: {
        opened: 'Investigation opened',
        team_changed: 'Team changed',
        updated: 'Analysis changed',
        submitted: 'Investigation submitted',
        approved: 'Investigation approved',
        returned: 'Investigation sent back to the team',
        pdf_generated: 'PDF report generated',
      },
    },
    capa: {
      action: 'Action',
      type: 'Type',
      priority: 'Priority',
      title: 'Title',
      description: 'Description',
      company: 'Company',
      site: 'Site',
      source: 'Origin',
      sourceTypes: {
        INCIDENT: 'Incident',
        RISK: 'Risk',
        INSPECTION_FINDING: 'Inspection finding',
        AUDIT_FINDING: 'Audit finding',
        EQUIPMENT_CHECK: 'Equipment check',
        SPILL: 'Spill',
        EMISSION_READING: 'Emission reading',
      },
      standalone: 'Standalone action',
      owner: 'Owner',
      dueDate: 'Due date',
      overdue: 'Overdue',
      createdBy: 'Created by',
      createdAt: 'Created at',
      follow: 'Follow-up',
      startedAt: 'Started at',
      completedAt: 'Declared done at',
      verification: 'Effectiveness verification',
      verifiedBy: 'Verified by',
      closedAt: 'Closed at',
      evidence: 'Active evidence',
      evidenceRequired: 'Evidence required',
      verificationRequired: 'Verification required',
      history: {
        created: 'Action created',
        updated: 'Description changed',
        reassigned: 'Owner or due date changed',
        started: 'Action started',
        completed: 'Action declared done',
        verified_effective: 'Verified: effective',
        verified_ineffective: 'Verified: ineffective, sent back to work',
        closed: 'Action closed',
        cancelled: 'Action cancelled',
        reopened: 'Action reopened',
        evidence_added: 'Evidence added',
        evidence_removed: 'Evidence removed',
        evidence_download_link_issued: 'Evidence downloaded',
        pdf_generated: 'PDF record generated',
      },
    },
    permit: {
      permit: 'Permit',
      type: 'Permit type',
      typeVersion: 'version {{number}}',
      company: 'Company',
      site: 'Site',
      location: 'Location',
      description: 'Work',
      startsAt: 'Planned start',
      endsAt: 'Planned end',
      responsible: 'Person in charge of the work',
      workers: 'Performers',
      taskAnalysis: 'Task analysis',
      inspection: 'Inspection before activation',
      extensions: 'Extensions',
      requestedBy: 'Requested by',
      createdAt: 'Created on',
      approvals: 'Approvals',
      step: 'Step {{number}}',
      noApproval: 'No approval',
      follow: 'Follow-up',
      submittedAt: 'Submitted on',
      approvedAt: 'Approved on',
      activatedAt: 'Activated on',
      completedAt: 'Completed on',
      closedAt: 'Closed on',
      statuses: {
        DRAFT: 'Draft',
        SUBMITTED: 'In review',
        APPROVED: 'Approved',
        ACTIVE: 'Active',
        SUSPENDED: 'Suspended',
        COMPLETED: 'Completed',
        CLOSED: 'Closed',
        REJECTED: 'Rejected',
        EXPIRED: 'Expired',
      },
      lockout: 'Lockout',
      lockoutRequired: 'The type requires a verified lockout before activation.',
      lockoutOptional: 'The type does not require a lockout.',
      noPoint: 'No isolation point',
      point: 'Point {{position}}',
      lock: 'lock {{number}}',
      appliedBy: 'applied by {{email}} on {{date}}',
      verifiedBy: 'verified by {{email}} on {{date}}',
      removedBy: 'removed by {{email}} on {{date}}',
      energies: {
        ELECTRICAL: 'electrical',
        MECHANICAL: 'mechanical',
        HYDRAULIC: 'hydraulic',
        PNEUMATIC: 'pneumatic',
        THERMAL: 'thermal',
        CHEMICAL: 'chemical',
        GRAVITY: 'gravity',
        OTHER: 'other',
      },
      pointStatuses: {
        PLANNED: 'Planned',
        APPLIED: 'Applied',
        VERIFIED: 'Verified',
        REMOVED: 'Removed',
        CANCELLED: 'Cancelled',
      },
      zone: 'Work zone',
      simops: 'Simultaneous operations',
      noOverlap: 'No other permit of the zone over this period',
      overlapPeriod: '{{location}}, from {{start}} to {{end}}',
      undecided: 'not decided',
      decisions: { ACCEPTED: 'accepted', REFUSED: 'refused' },
      decidedBy: 'by {{email}} on {{date}}: {{reason}}',
      history: {
        created: 'Permit created',
        updated: 'Draft changed',
        submitted: 'Permit submitted',
        approval_recorded: 'Approval recorded',
        approved: 'Permit approved',
        rejected: 'Permit rejected',
        activated: 'Permit activated',
        suspended: 'Permit suspended',
        resumed: 'Permit resumed',
        extended: 'Permit extended',
        completed: 'Work completed',
        closed: 'Permit closed',
        pdf_generated: 'PDF record generated',
        isolation_added: 'Isolation point added',
        isolation_updated: 'Isolation point changed',
        isolation_applied: 'Lockout applied',
        isolation_verified: 'Lockout verified',
        isolation_removed: 'Lockout removed',
        isolation_cancelled: 'Isolation point cancelled',
        simops_accepted: 'Simultaneous operations accepted',
        simops_refused: 'Simultaneous operations refused',
      },
    },
    trainingAttestation: {
      attestation: 'Attestation',
      statement: '{{name}} attended and passed the training "{{course}}".',
      person: 'Worker',
      personNumber: 'Number',
      course: 'Training',
      courseCode: 'Code',
      site: 'Site',
      period: 'Dates',
      periodValue: 'from {{from}} to {{to}}',
      trainer: 'Trainer',
      result: 'Result',
      passed: 'Passed',
      qualification: 'Qualification delivered',
      qualificationValue: '{{type}}, obtained on {{from}}',
      expiresOn: 'Valid until',
      noExpiry: 'No end',
      validation: 'Validation',
      validatedAt: 'Session validated on',
      validatedBy: 'Validated by',
      statuses: { PLANNED: 'Planned', VALIDATED: 'Validated', CANCELLED: 'Cancelled' },
    },
    audit: {
      audit: 'Audit',
      title: 'Title',
      company: 'Company',
      site: 'Audited site',
      plannedDate: 'Planned date',
      scope: 'Scope',
      grid: 'Grid',
      gridVersion: 'version {{number}}',
      team: 'Audit team',
      lead: 'Lead auditor',
      members: 'Members',
      createdBy: 'Planned by',
      follow: 'Follow-up',
      startedAt: 'Started on',
      completedAt: 'Completed on',
      closedAt: 'Closed on',
      cancelledAt: 'Cancelled on',
      findings: 'Findings',
      noFinding: 'No finding',
      general: 'General finding',
      onPoint: 'Section {{section}}, point {{point}}',
      requirement: 'Requirement: {{requirement}}',
      recordedBy: 'Recorded by {{email}} on {{date}}',
      withdrawn: 'Withdrawn',
      classes: {
        MAJOR_NONCONFORMITY: 'Major nonconformity',
        MINOR_NONCONFORMITY: 'Minor nonconformity',
        OBSERVATION: 'Observation',
        STRENGTH: 'Strength',
      },
      summary: 'Summary',
      classCount: '{{class}}: {{count}}',
      conclusion: 'Conclusion',
      noConclusion: 'No conclusion yet',
      statuses: {
        PLANNED: 'Planned',
        IN_PROGRESS: 'In progress',
        COMPLETED: 'Completed',
        CLOSED: 'Closed',
        CANCELLED: 'Cancelled',
      },
      history: {
        created: 'Audit planned',
        updated: 'Plan changed',
        started: 'Audit started',
        completed: 'Audit completed',
        closed: 'Audit closed',
        cancelled: 'Audit cancelled',
        conclusion_saved: 'Conclusion saved',
        finding_recorded: 'Finding recorded',
        finding_updated: 'Finding changed',
        finding_withdrawn: 'Finding withdrawn',
        pdf_generated: 'PDF report generated',
      },
    },
    equipmentLabels: {
      demo: 'DEMO',
      scan: 'Scan, then sign in',
    },
    wasteManifest: {
      removal: 'Removal',
      company: 'Company',
      site: 'Site',
      wasteType: 'Waste type',
      hazardous: 'Hazardous',
      collector: 'Collector',
      carrier: 'Carrier',
      destination: 'Destination',
      plannedRoute: 'Planned route',
      notes: 'Notes',
      createdBy: 'Prepared by',
      lots: 'Lots removed',
      noLot: 'No lot',
      lotLine: '{{quantity}}, produced on {{date}}, stored: {{location}}',
      total: 'Total quantity',
      removedOn: 'Removed on',
      reception: 'Reception',
      receivedOn: 'Received on',
      receivedQuantity: 'Quantity received',
      actualRoute: 'Actual route',
      discrepancy: 'Reason for the gap',
      receiptFiles: 'Receipt files',
      notReceived: 'Not received yet',
      units: { KG: 'kg', T: 't', L: 'L', M3: 'm³' },
      statuses: {
        DRAFT: 'Draft',
        REMOVED: 'Removed',
        RECEIVED: 'Received',
        CLOSED: 'Closed',
        CANCELLED: 'Cancelled',
      },
      history: {
        created: 'Manifest created',
        updated: 'Manifest edited',
        lots_changed: 'Lots changed',
        removed: 'Waste removed',
        receipt_recorded: 'Receipt recorded',
        receipt_file_added: 'Receipt file added',
        receipt_file_link_issued: 'Receipt file downloaded',
        received: 'Manifest received',
        closed: 'Manifest closed',
        cancelled: 'Manifest cancelled',
        pdf_generated: 'PDF generated',
      },
    },
    spill: {
      spill: 'Spill',
      company: 'Company',
      site: 'Site',
      occurredAt: 'Occurred on',
      product: 'Product',
      estimatedQuantity: 'Estimated quantity',
      media: 'Media reached',
      location: 'Location',
      description: 'Description',
      incident: 'Related incident',
      incidentHidden: 'Incident outside your scope',
      createdBy: 'Reported by',
      response: 'Response',
      containmentMeasures: 'Containment measures',
      cleanupMeasures: 'Clean-up measures',
      recoveredQuantity: 'Recovered quantity',
      photos: 'Photos and documents',
      units: { L: 'L', M3: 'm³', KG: 'kg', T: 't' },
      mediaNames: { SOIL: 'Soil', FRESHWATER: 'Fresh water', SEA: 'Sea' },
      statuses: {
        DECLARED: 'Reported',
        CONTAINED: 'Contained',
        CLEANED: 'Cleaned up',
        CLOSED: 'Closed',
      },
      history: {
        declared: 'Spill reported',
        updated: 'Spill edited',
        contained: 'Spill contained',
        cleaned: 'Spill cleaned up',
        closed: 'Spill closed',
        returned: 'Step sent back',
        photo_added: 'Photo added',
        photo_removed: 'Photo removed',
        photo_download_link_issued: 'Photo downloaded',
        pdf_generated: 'PDF generated',
      },
    },
  },
};

/** Replaces each `{{name}}` of a label. */
export function fill(label: string, values: Record<string, string | number>): string {
  return label.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}
