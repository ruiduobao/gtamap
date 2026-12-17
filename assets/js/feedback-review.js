/*!
 * GTAmap · Private feedback review panel (maintainers only)
 * Zero dependencies. Loaded by feedback.html with <script defer>.
 *
 * Mount contract:
 *   feedback.html provides an empty <section id="feedback-review" hidden></section>.
 *   This module reads GET /api/community/feedback/status first. Only when the
 *   server returns can_review === true does it reveal the container and request
 *   the private report list. Everyone else keeps seeing nothing.
 *
 * Security:
 *   - Relative same-origin requests only, credentials: 'same-origin'.
 *   - No user-controlled text is ever assigned to innerHTML / markup.
 *   - No tokens, emails, descriptions or notes are put into URLs or logs.
 *   - Attachments are fetched as blobs and saved via download; never previewed.
 */
(function () {
  'use strict';

  var API_BASE = '/api/community/feedback';
  var MOUNT_ID = 'feedback-review';
  var STYLE_ID = 'gtamap-feedback-review-style';
  var PAGE_LIMIT = 20;
  var STATUSES = ['new', 'triaged', 'accepted', 'rejected', 'spam', 'duplicate'];
  var TYPES = ['data_error', 'missing', 'boundary', 'attribute', 'feature', 'other'];
  var LOCALES = {
    en: 'en-US', zh: 'zh-CN', ja: 'ja-JP', fr: 'fr-FR', ko: 'ko-KR',
    pt: 'pt-BR', de: 'de-DE', hi: 'hi-IN', es: 'es-ES'
  };

  var MESSAGES = {
    en: {
      title: 'Maintainer review',
      subtitle: 'Private feedback queue. Visible only to authorized maintainers.',
      refresh: 'Refresh',
      filter: 'Status',
      all: 'All',
      loading: 'Loading…',
      empty: 'No reports to review.',
      loadMore: 'Load more',
      details: 'Details',
      back: 'Back to list',
      received: 'Received',
      updated: 'Updated',
      submitter: 'Submitter',
      contact: 'Contact email',
      type: 'Type',
      country: 'Country',
      iso3: 'ISO3',
      level: 'Level',
      year: 'Year',
      description: 'Description',
      sourceUrl: 'Source URL',
      attachments: 'Attachments',
      noAttachments: 'No attachments.',
      download: 'Download',
      downloadFailed: 'Download failed.',
      downloadExpired: 'Attachment expired or unavailable.',
      status: 'Review status',
      note: 'Review note (optional)',
      notePlaceholder: 'Internal note for the review log',
      save: 'Update status',
      saving: 'Saving…',
      saved: 'Status updated.',
      saveFailed: 'Could not update the status.',
      reviewLog: 'Review history',
      noLog: 'No review history.',
      by: 'by',
      noDescription: '(no description)',
      charCount: '{n}/2000',
      error: 'Could not load the review queue.',
      notFound: 'Report not found.',
      tooMany: 'Too many requests. Please try again later.',
      'st.new': 'New', 'st.triaged': 'Triaged', 'st.accepted': 'Accepted',
      'st.rejected': 'Rejected', 'st.spam': 'Spam', 'st.duplicate': 'Duplicate',
      'tp.data_error': 'Data error', 'tp.missing': 'Missing country or year',
      'tp.boundary': 'Boundary issue', 'tp.attribute': 'Attribute or code error',
      'tp.feature': 'Feature request', 'tp.other': 'Other',
      'lv.adm0': 'ADM0', 'lv.adm1': 'ADM1', 'lv.adm2': 'ADM2'
    },
    zh: {
      title: '维护者审核',
      subtitle: '私有反馈队列，仅向获授权的维护者显示。',
      refresh: '刷新',
      filter: '状态',
      all: '全部',
      loading: '加载中…',
      empty: '暂无可审核的反馈。',
      loadMore: '加载更多',
      details: '详情',
      back: '返回列表',
      received: '接收时间',
      updated: '更新时间',
      submitter: '提交者',
      contact: '联系邮箱',
      type: '类型',
      country: '国家/地区',
      iso3: 'ISO3',
      level: '层级',
      year: '年份',
      description: '问题描述',
      sourceUrl: '来源链接',
      attachments: '附件',
      noAttachments: '无附件。',
      download: '下载',
      downloadFailed: '下载失败。',
      downloadExpired: '附件已过期或不可用。',
      status: '处理状态',
      note: '审核备注（可选）',
      notePlaceholder: '供审核记录使用的内部备注',
      save: '更新状态',
      saving: '正在保存…',
      saved: '状态已更新。',
      saveFailed: '无法更新状态。',
      reviewLog: '审核记录',
      noLog: '暂无审核记录。',
      by: '操作者',
      noDescription: '（无描述）',
      charCount: '{n}/2000',
      error: '无法加载审核队列。',
      notFound: '未找到该反馈。',
      tooMany: '请求过于频繁，请稍后再试。',
      'st.new': '待处理', 'st.triaged': '已分诊', 'st.accepted': '已采纳',
      'st.rejected': '已拒绝', 'st.spam': '垃圾信息', 'st.duplicate': '重复',
      'tp.data_error': '数据纠错', 'tp.missing': '缺少国家或年份',
      'tp.boundary': '边界问题', 'tp.attribute': '属性或代码错误',
      'tp.feature': '功能建议', 'tp.other': '其他',
      'lv.adm0': 'ADM0', 'lv.adm1': 'ADM1', 'lv.adm2': 'ADM2'
    },
    ja: {
      title: 'メンテナー審査',
      subtitle: '非公開のフィードバックキューです。許可されたメンテナーのみに表示されます。',
      refresh: '更新',
      filter: 'ステータス',
      all: 'すべて',
      loading: '読み込み中…',
      empty: '審査待ちのフィードバックはありません。',
      loadMore: 'もっと読み込む',
      details: '詳細',
      back: '一覧に戻る',
      received: '受信日時',
      updated: '更新日時',
      submitter: '投稿者',
      contact: '連絡先メール',
      type: '種別',
      country: '国・地域',
      iso3: 'ISO3',
      level: '階層',
      year: '年',
      description: '内容',
      sourceUrl: '情報源 URL',
      attachments: '添付ファイル',
      noAttachments: '添付ファイルはありません。',
      download: 'ダウンロード',
      downloadFailed: 'ダウンロードに失敗しました。',
      downloadExpired: '添付ファイルの有効期限切れまたは利用不可です。',
      status: '審査ステータス',
      note: '審査メモ（任意）',
      notePlaceholder: '審査履歴用の内部メモ',
      save: 'ステータスを更新',
      saving: '保存中…',
      saved: 'ステータスを更新しました。',
      saveFailed: 'ステータスを更新できませんでした。',
      reviewLog: '審査履歴',
      noLog: '審査履歴はありません。',
      by: '担当',
      noDescription: '（説明なし）',
      charCount: '{n}/2000',
      error: '審査キューを読み込めませんでした。',
      notFound: 'レポートが見つかりません。',
      tooMany: 'リクエストが多すぎます。しばらくお待ちください。',
      'st.new': '新規', 'st.triaged': 'トリアージ済', 'st.accepted': '採用',
      'st.rejected': '却下', 'st.spam': 'スパム', 'st.duplicate': '重複',
      'tp.data_error': 'データ修正', 'tp.missing': '国・年の不足',
      'tp.boundary': '境界の問題', 'tp.attribute': '属性・コードの誤り',
      'tp.feature': '機能要望', 'tp.other': 'その他',
      'lv.adm0': 'ADM0', 'lv.adm1': 'ADM1', 'lv.adm2': 'ADM2'
    },
    fr: {
      title: 'Examen par les mainteneurs',
      subtitle: 'File de retours privée. Visible uniquement par les mainteneurs autorisés.',
      refresh: 'Actualiser',
      filter: 'Statut',
      all: 'Tous',
      loading: 'Chargement…',
      empty: 'Aucun retour à examiner.',
      loadMore: 'Charger plus',
      details: 'Détails',
      back: 'Retour à la liste',
      received: 'Reçu le',
      updated: 'Mis à jour',
      submitter: 'Auteur',
      contact: 'E-mail de contact',
      type: 'Type',
      country: 'Pays',
      iso3: 'ISO3',
      level: 'Niveau',
      year: 'Année',
      description: 'Description',
      sourceUrl: 'URL source',
      attachments: 'Pièces jointes',
      noAttachments: 'Aucune pièce jointe.',
      download: 'Télécharger',
      downloadFailed: 'Échec du téléchargement.',
      downloadExpired: 'Pièce jointe expirée ou indisponible.',
      status: 'Statut d’examen',
      note: 'Note d’examen (facultative)',
      notePlaceholder: 'Note interne pour l’historique',
      save: 'Mettre à jour le statut',
      saving: 'Enregistrement…',
      saved: 'Statut mis à jour.',
      saveFailed: 'Impossible de mettre à jour le statut.',
      reviewLog: 'Historique d’examen',
      noLog: 'Aucun historique d’examen.',
      by: 'par',
      noDescription: '(aucune description)',
      charCount: '{n}/2000',
      error: 'Impossible de charger la file d’examen.',
      notFound: 'Rapport introuvable.',
      tooMany: 'Trop de requêtes. Veuillez réessayer plus tard.',
      'st.new': 'Nouveau', 'st.triaged': 'Trié', 'st.accepted': 'Accepté',
      'st.rejected': 'Rejeté', 'st.spam': 'Spam', 'st.duplicate': 'Doublon',
      'tp.data_error': 'Erreur de données', 'tp.missing': 'Pays ou année manquant',
      'tp.boundary': 'Problème de limites', 'tp.attribute': 'Attribut ou code',
      'tp.feature': 'Demande de fonctionnalité', 'tp.other': 'Autre',
      'lv.adm0': 'ADM0', 'lv.adm1': 'ADM1', 'lv.adm2': 'ADM2'
    },
    ko: {
      title: '유지보수자 검토',
      subtitle: '비공개 피드백 대기열입니다. 권한이 부여된 유지보수자에게만 표시됩니다.',
      refresh: '새로고침',
      filter: '상태',
      all: '전체',
      loading: '불러오는 중…',
      empty: '검토할 피드백이 없습니다.',
      loadMore: '더 불러오기',
      details: '상세',
      back: '목록으로',
      received: '접수 시간',
      updated: '업데이트',
      submitter: '제출자',
      contact: '연락처 이메일',
      type: '유형',
      country: '국가/지역',
      iso3: 'ISO3',
      level: '단계',
      year: '연도',
      description: '설명',
      sourceUrl: '출처 URL',
      attachments: '첨부 파일',
      noAttachments: '첨부 파일이 없습니다.',
      download: '다운로드',
      downloadFailed: '다운로드에 실패했습니다.',
      downloadExpired: '첨부 파일이 만료되었거나 사용할 수 없습니다.',
      status: '검토 상태',
      note: '검토 메모(선택)',
      notePlaceholder: '검토 기록용 내부 메모',
      save: '상태 업데이트',
      saving: '저장 중…',
      saved: '상태가 업데이트되었습니다.',
      saveFailed: '상태를 업데이트할 수 없습니다.',
      reviewLog: '검토 기록',
      noLog: '검토 기록이 없습니다.',
      by: '작성자',
      noDescription: '(설명 없음)',
      charCount: '{n}/2000',
      error: '검토 대기열을 불러올 수 없습니다.',
      notFound: '보고서를 찾을 수 없습니다.',
      tooMany: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.',
      'st.new': '신규', 'st.triaged': '분류됨', 'st.accepted': '수용됨',
      'st.rejected': '거부됨', 'st.spam': '스팸', 'st.duplicate': '중복',
      'tp.data_error': '데이터 오류', 'tp.missing': '국가 또는 연도 누락',
      'tp.boundary': '경계 문제', 'tp.attribute': '속성 또는 코드 오류',
      'tp.feature': '기능 요청', 'tp.other': '기타',
      'lv.adm0': 'ADM0', 'lv.adm1': 'ADM1', 'lv.adm2': 'ADM2'
    },
    pt: {
      title: 'Revisão de mantenedores',
      subtitle: 'Fila privada de feedback. Visível apenas para mantenedores autorizados.',
      refresh: 'Atualizar',
      filter: 'Status',
      all: 'Todos',
      loading: 'Carregando…',
      empty: 'Nenhum relato para revisar.',
      loadMore: 'Carregar mais',
      details: 'Detalhes',
      back: 'Voltar à lista',
      received: 'Recebido em',
      updated: 'Atualizado em',
      submitter: 'Remetente',
      contact: 'E-mail de contato',
      type: 'Tipo',
      country: 'País',
      iso3: 'ISO3',
      level: 'Nível',
      year: 'Ano',
      description: 'Descrição',
      sourceUrl: 'URL da fonte',
      attachments: 'Anexos',
      noAttachments: 'Nenhum anexo.',
      download: 'Baixar',
      downloadFailed: 'Falha no download.',
      downloadExpired: 'Anexo expirado ou indisponível.',
      status: 'Status da revisão',
      note: 'Nota de revisão (opcional)',
      notePlaceholder: 'Nota interna para o histórico',
      save: 'Atualizar status',
      saving: 'Salvando…',
      saved: 'Status atualizado.',
      saveFailed: 'Não foi possível atualizar o status.',
      reviewLog: 'Histórico de revisão',
      noLog: 'Nenhum histórico de revisão.',
      by: 'por',
      noDescription: '(sem descrição)',
      charCount: '{n}/2000',
      error: 'Não foi possível carregar a fila de revisão.',
      notFound: 'Relato não encontrado.',
      tooMany: 'Muitas solicitações. Tente novamente mais tarde.',
      'st.new': 'Novo', 'st.triaged': 'Triagem', 'st.accepted': 'Aceito',
      'st.rejected': 'Rejeitado', 'st.spam': 'Spam', 'st.duplicate': 'Duplicado',
      'tp.data_error': 'Erro de dados', 'tp.missing': 'País ou ano ausente',
      'tp.boundary': 'Problema de limite', 'tp.attribute': 'Atributo ou código',
      'tp.feature': 'Solicitação de recurso', 'tp.other': 'Outro',
      'lv.adm0': 'ADM0', 'lv.adm1': 'ADM1', 'lv.adm2': 'ADM2'
    },
    de: {
      title: 'Maintainer-Prüfung',
      subtitle: 'Private Feedback-Warteschlange. Nur für autorisierte Maintainer sichtbar.',
      refresh: 'Aktualisieren',
      filter: 'Status',
      all: 'Alle',
      loading: 'Wird geladen…',
      empty: 'Keine Meldungen zur Prüfung.',
      loadMore: 'Mehr laden',
      details: 'Details',
      back: 'Zurück zur Liste',
      received: 'Eingegangen',
      updated: 'Aktualisiert',
      submitter: 'Einreicher',
      contact: 'Kontakt-E-Mail',
      type: 'Typ',
      country: 'Land',
      iso3: 'ISO3',
      level: 'Ebene',
      year: 'Jahr',
      description: 'Beschreibung',
      sourceUrl: 'Quell-URL',
      attachments: 'Anhänge',
      noAttachments: 'Keine Anhänge.',
      download: 'Herunterladen',
      downloadFailed: 'Download fehlgeschlagen.',
      downloadExpired: 'Anhang abgelaufen oder nicht verfügbar.',
      status: 'Prüfstatus',
      note: 'Prüfnotiz (optional)',
      notePlaceholder: 'Interne Notiz für das Prüfprotokoll',
      save: 'Status aktualisieren',
      saving: 'Speichern…',
      saved: 'Status aktualisiert.',
      saveFailed: 'Status konnte nicht aktualisiert werden.',
      reviewLog: 'Prüfverlauf',
      noLog: 'Kein Prüfverlauf.',
      by: 'von',
      noDescription: '(keine Beschreibung)',
      charCount: '{n}/2000',
      error: 'Prüfungswarteschlange konnte nicht geladen werden.',
      notFound: 'Meldung nicht gefunden.',
      tooMany: 'Zu viele Anfragen. Bitte später erneut versuchen.',
      'st.new': 'Neu', 'st.triaged': 'Triage', 'st.accepted': 'Angenommen',
      'st.rejected': 'Abgelehnt', 'st.spam': 'Spam', 'st.duplicate': 'Duplikat',
      'tp.data_error': 'Datenfehler', 'tp.missing': 'Land oder Jahr fehlt',
      'tp.boundary': 'Grenzproblem', 'tp.attribute': 'Attribut- oder Codefehler',
      'tp.feature': 'Funktionswunsch', 'tp.other': 'Sonstiges',
      'lv.adm0': 'ADM0', 'lv.adm1': 'ADM1', 'lv.adm2': 'ADM2'
    },
    hi: {
      title: 'अनुरक्षक समीक्षा',
      subtitle: 'निजी फ़ीडबैक कतार। केवल अधिकृत अनुरक्षकों को दिखती है।',
      refresh: 'ताज़ा करें',
      filter: 'स्थिति',
      all: 'सभी',
      loading: 'लोड हो रहा है…',
      empty: 'समीक्षा के लिए कोई रिपोर्ट नहीं।',
      loadMore: 'और लोड करें',
      details: 'विवरण',
      back: 'सूची पर वापस',
      received: 'प्राप्त समय',
      updated: 'अद्यतन',
      submitter: 'प्रस्तुतकर्ता',
      contact: 'संपर्क ईमेल',
      type: 'प्रकार',
      country: 'देश/क्षेत्र',
      iso3: 'ISO3',
      level: 'स्तर',
      year: 'वर्ष',
      description: 'विवरण',
      sourceUrl: 'स्रोत URL',
      attachments: 'अनुलग्नक',
      noAttachments: 'कोई अनुलग्नक नहीं।',
      download: 'डाउनलोड',
      downloadFailed: 'डाउनलोड विफल।',
      downloadExpired: 'अनुलग्नक समय सीमा समाप्त या अनुपलब्ध है।',
      status: 'समीक्षा स्थिति',
      note: 'समीक्षा नोट (वैकल्पिक)',
      notePlaceholder: 'समीक्षा लॉग के लिए आंतरिक नोट',
      save: 'स्थिति अपडेट करें',
      saving: 'सहेजा जा रहा है…',
      saved: 'स्थिति अपडेट हुई।',
      saveFailed: 'स्थिति अपडेट नहीं हो सकी।',
      reviewLog: 'समीक्षा इतिहास',
      noLog: 'कोई समीक्षा इतिहास नहीं।',
      by: 'द्वारा',
      noDescription: '(कोई विवरण नहीं)',
      charCount: '{n}/2000',
      error: 'समीक्षा कतार लोड नहीं हो सकी।',
      notFound: 'रिपोर्ट नहीं मिली।',
      tooMany: 'बहुत अधिक अनुरोध। कृपया बाद में पुनः प्रयास करें।',
      'st.new': 'नया', 'st.triaged': 'ट्राइएज', 'st.accepted': 'स्वीकृत',
      'st.rejected': 'अस्वीकृत', 'st.spam': 'स्पैम', 'st.duplicate': 'डुप्लिकेट',
      'tp.data_error': 'डेटा त्रुटि', 'tp.missing': 'देश या वर्ष अनुपस्थित',
      'tp.boundary': 'सीमा समस्या', 'tp.attribute': 'विशेषता या कोड त्रुटि',
      'tp.feature': 'सुविधा अनुरोध', 'tp.other': 'अन्य',
      'lv.adm0': 'ADM0', 'lv.adm1': 'ADM1', 'lv.adm2': 'ADM2'
    },
    es: {
      title: 'Revisión de mantenedores',
      subtitle: 'Cola privada de comentarios. Visible solo para mantenedores autorizados.',
      refresh: 'Actualizar',
      filter: 'Estado',
      all: 'Todos',
      loading: 'Cargando…',
      empty: 'No hay informes para revisar.',
      loadMore: 'Cargar más',
      details: 'Detalles',
      back: 'Volver a la lista',
      received: 'Recibido',
      updated: 'Actualizado',
      submitter: 'Remitente',
      contact: 'Correo de contacto',
      type: 'Tipo',
      country: 'País',
      iso3: 'ISO3',
      level: 'Nivel',
      year: 'Año',
      description: 'Descripción',
      sourceUrl: 'URL de origen',
      attachments: 'Adjuntos',
      noAttachments: 'Sin adjuntos.',
      download: 'Descargar',
      downloadFailed: 'Error al descargar.',
      downloadExpired: 'El adjunto ha caducado o no está disponible.',
      status: 'Estado de revisión',
      note: 'Nota de revisión (opcional)',
      notePlaceholder: 'Nota interna para el historial',
      save: 'Actualizar estado',
      saving: 'Guardando…',
      saved: 'Estado actualizado.',
      saveFailed: 'No se pudo actualizar el estado.',
      reviewLog: 'Historial de revisión',
      noLog: 'Sin historial de revisión.',
      by: 'por',
      noDescription: '(sin descripción)',
      charCount: '{n}/2000',
      error: 'No se pudo cargar la cola de revisión.',
      notFound: 'Informe no encontrado.',
      tooMany: 'Demasiadas solicitudes. Inténtalo de nuevo más tarde.',
      'st.new': 'Nuevo', 'st.triaged': 'Clasificado', 'st.accepted': 'Aceptado',
      'st.rejected': 'Rechazado', 'st.spam': 'Spam', 'st.duplicate': 'Duplicado',
      'tp.data_error': 'Error de datos', 'tp.missing': 'País o año faltante',
      'tp.boundary': 'Problema de límites', 'tp.attribute': 'Atributo o código',
      'tp.feature': 'Solicitud de función', 'tp.other': 'Otro',
      'lv.adm0': 'ADM0', 'lv.adm1': 'ADM1', 'lv.adm2': 'ADM2'
    }
  };

  var CSS = [
    '.fbr{--fbr-border:#d6dde3;--fbr-bg:#fff;--fbr-fg:#16212b;--fbr-mut:#5c6b78;--fbr-brand:#0b6b6b;--fbr-soft:#f4f7f9;--fbr-err:#b42318;--fbr-ok:#0f6b3f;',
    'border:1px solid var(--fbr-border);border-radius:12px;padding:16px 18px;margin:28px 0;background:var(--fbr-bg);color:var(--fbr-fg);font-size:14px;line-height:1.5}',
    '@media (prefers-color-scheme:dark){.fbr{--fbr-border:#2b3a46;--fbr-bg:#111a22;--fbr-fg:#e6edf3;--fbr-mut:#9fb0be;--fbr-brand:#4cc3c3;--fbr-soft:#17232d;--fbr-err:#ff8a80;--fbr-ok:#7ee2a8}}',
    '.fbr *{box-sizing:border-box}',
    '.fbr-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}',
    '.fbr-title{font-size:18px;margin:0}',
    '.fbr-sub{margin:4px 0 12px;color:var(--fbr-mut);font-size:13px}',
    '.fbr-btn{font:inherit;cursor:pointer;border:1px solid var(--fbr-border);background:var(--fbr-soft);color:var(--fbr-fg);border-radius:8px;padding:6px 12px}',
    '.fbr-btn:hover{border-color:var(--fbr-brand)}',
    '.fbr-btn--primary{background:var(--fbr-brand);border-color:var(--fbr-brand);color:#fff}',
    '@media (prefers-color-scheme:dark){.fbr-btn--primary{color:#062024}}',
    '.fbr-btn:disabled{opacity:.55;cursor:default}',
    '.fbr-btn--sm{padding:4px 9px;font-size:12.5px}',
    '.fbr-toolbar{display:flex;align-items:center;gap:10px;margin:8px 0 12px;flex-wrap:wrap}',
    '.fbr-select,.fbr-textarea{font:inherit;color:var(--fbr-fg);background:var(--fbr-bg);border:1px solid var(--fbr-border);border-radius:8px;padding:6px 8px}',
    '.fbr-textarea{width:100%;min-height:84px;resize:vertical}',
    '.fbr-muted{color:var(--fbr-mut);font-size:12.5px}',
    '.fbr-error{color:var(--fbr-err);margin:8px 0}',
    '.fbr-ok{color:var(--fbr-ok);margin:8px 0}',
    '.fbr-list{display:flex;flex-direction:column;gap:10px}',
    '.fbr-card{border:1px solid var(--fbr-border);border-radius:10px;padding:10px 12px;background:var(--fbr-soft)}',
    '.fbr-card__top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
    '.fbr-card__foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;flex-wrap:wrap}',
    '.fbr-id{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}',
    '.fbr-badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600;background:var(--fbr-border);color:var(--fbr-fg)}',
    '.fbr-desc{margin:6px 0 0;white-space:pre-wrap;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}',
    '.fbr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px 16px;margin:10px 0}',
    '.fbr-kv__k{font-size:12px;color:var(--fbr-mut);display:block}',
    '.fbr-kv__v{overflow-wrap:anywhere}',
    '.fbr-detail{border-top:1px solid var(--fbr-border);padding-top:12px}',
    '.fbr-body{white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0;padding:10px;border-radius:8px;background:var(--fbr-soft);border:1px solid var(--fbr-border);display:block}',
    '.fbr-att{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border:1px solid var(--fbr-border);border-radius:8px;padding:8px 10px;margin:6px 0}',
    '.fbr-log{list-style:none;padding:0;margin:6px 0}',
    '.fbr-log li{border-left:3px solid var(--fbr-border);padding:4px 0 4px 10px;margin:0 0 8px}',
    '.fbr-field{margin:10px 0}',
    '.fbr-label{display:block;font-size:12.5px;color:var(--fbr-mut);margin:12px 0 4px;font-weight:600}',
    '.fbr-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}'
  ].join('');

  var state = {
    root: null,
    lang: 'en',
    status: null,
    authorized: false,
    items: [],
    filter: '',
    before: null,
    hasMore: false,
    listLoading: false,
    listError: '',
    listSeq: 0,
    statusSeq: 0,
    detailSeq: 0,
    reviewSeq: 0,
    downloadSeq: 0,
    revalidateOnShow: false,
    selectedId: null,
    detail: null,
    detailLoading: false,
    detailError: '',
    reviewDraft: 'new',
    noteDraft: '',
    saving: false,
    saveMsg: '',
    saveError: '',
    downloadingId: '',
    downloadError: '',
    downloadErrorId: ''
  };

  function has(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function getLang() {
    var code = '';
    try {
      if (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLang === 'function') {
        code = window.GTAMAP_I18N.getLang();
      }
    } catch (e) { /* ignore */ }
    if (!code) {
      try { code = window.localStorage.getItem('gtamap_lang') || ''; } catch (e) { /* ignore */ }
    }
    if (!code && document.documentElement) code = document.documentElement.lang || '';
    code = String(code || 'en').toLowerCase().slice(0, 2);
    return has(MESSAGES, code) ? code : 'en';
  }

  function t(key, params) {
    var pack = MESSAGES[state.lang] || MESSAGES.en;
    var s = has(pack, key) ? pack[key] : (has(MESSAGES.en, key) ? MESSAGES.en[key] : key);
    if (params) {
      s = String(s).replace(/\{(\w+)\}/g, function (m, k) {
        return has(params, k) ? String(params[k]) : m;
      });
    }
    return s;
  }

  function localeFor() {
    try {
      if (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLocale === 'function') {
        var loc = window.GTAMAP_I18N.getLocale();
        if (loc) return loc;
      }
    } catch (e) { /* ignore */ }
    return LOCALES[state.lang] || 'en-US';
  }

  function str(v) {
    if (v === null || v === undefined) return '';
    return typeof v === 'string' ? v : String(v);
  }

  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  function isReceiptId(v) {
    return typeof v === 'string' && /^fb_[A-Za-z0-9_-]{1,64}$/.test(v);
  }

  function isAttachmentId(v) {
    return typeof v === 'string' && /^att_[A-Za-z0-9_-]{1,64}$/.test(v);
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function button(label, cls, handler) {
    var b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', function (e) {
      if (e && e.preventDefault) e.preventDefault();
      handler(e);
    });
    return b;
  }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function apiPath(path) {
    if (typeof path !== 'string' || path.charAt(0) !== '/') throw new Error('invalid path');
    var full = API_BASE + path;
    if (typeof location !== 'undefined' && location.origin && location.origin !== 'null') {
      var u;
      try { u = new URL(full, location.href); } catch (e) { throw new Error('invalid url'); }
      if (u.origin !== location.origin) throw new Error('cross-origin blocked');
    }
    return full;
  }

  function requestJson(method, path, body, timeoutMs) {
    var url = apiPath(path);
    var init = {
      method: method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Accept': 'application/json' }
    };
    if (body !== undefined && body !== null) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = null;
    if (controller && timeoutMs) {
      init.signal = controller.signal;
      timer = setTimeout(function () { try { controller.abort(); } catch (e) { /* ignore */ } }, timeoutMs);
    }
    return fetch(url, init).then(function (res) {
      if (timer) clearTimeout(timer);
      if (res.status === 401 || res.status === 403) {
        var authErr = new Error('forbidden');
        authErr.auth = true;
        authErr.status = res.status;
        throw authErr;
      }
      if (!res.ok) {
        var err = new Error('http_' + res.status);
        err.status = res.status;
        throw err;
      }
      return res.json();
    }, function () {
      if (timer) clearTimeout(timer);
      throw new Error('network');
    });
  }

  function statusLabel(s) {
    var key = 'st.' + s;
    var v = t(key);
    return v === key ? (s ? String(s) : '—') : v;
  }

  function typeLabel(v) {
    var key = 'tp.' + v;
    var s = t(key);
    return s === key ? (v ? String(v) : '—') : s;
  }

  function levelLabel(v) {
    var key = 'lv.' + String(v || '').toLowerCase();
    var s = t(key);
    return s === key ? (v ? String(v).toUpperCase() : '—') : s;
  }

  function fmtDate(raw) {
    if (!raw) return '—';
    var d = new Date(raw);
    if (isNaN(d.getTime())) return String(raw);
    try {
      return new Intl.DateTimeFormat(localeFor(), {
        year: 'numeric', month: 'short', day: '2-digit',
        hour: '2-digit', minute: '2-digit'
      }).format(d);
    } catch (e) {
      return d.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
    }
  }

  function formatBytes(n) {
    n = Number(n);
    if (!isFinite(n) || n < 0) return '—';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1).replace(/\.0$/, '') + ' KB';
    return (n / 1048576).toFixed(2).replace(/\.?0+$/, '') + ' MB';
  }

  function safeHttpUrl(raw) {
    if (typeof raw !== 'string') return null;
    var s = raw.trim();
    if (!s || s.length > 2048) return null;
    if (/[\u0000-\u001f\u007f]/.test(s)) return null;
    try {
      var u = new URL(s);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      // Never turn user-supplied links into authenticated same-origin requests
      // or display URL-embedded credentials.
      if (u.username || u.password) return null;
      if (typeof location !== 'undefined' && location.origin && location.origin !== 'null' && u.origin === location.origin) return null;
      return u.href;
    } catch (e) { /* not a URL */ }
    return null;
  }

  function safeFilename(name) {
    var s = str(name).replace(/[\u0000-\u001f\u007f\/\\"]/g, '_').trim();
    if (!s || s === '.' || s === '..') return 'attachment';
    if (s.length > 120) {
      var dot = s.lastIndexOf('.');
      var ext = dot > 0 && s.length - dot <= 12 ? s.slice(dot) : '';
      s = s.slice(0, 120 - ext.length) + ext;
    }
    return s;
  }

  function normalizeAttachments(raw) {
    var out = [];
    if (!Array.isArray(raw)) return out;
    for (var i = 0; i < raw.length; i++) {
      var a = raw[i];
      if (!a || typeof a !== 'object' || !isAttachmentId(a.attachment_id)) continue;
      out.push({
        attachment_id: a.attachment_id,
        filename: str(a.filename) || 'attachment',
        content_type: str(a.content_type),
        size_bytes: num(a.size_bytes),
        sha256: str(a.sha256),
        created_at: str(a.created_at)
      });
    }
    return out;
  }

  function normalizeItem(raw) {
    if (!raw || typeof raw !== 'object' || !isReceiptId(raw.receipt_id)) return null;
    var attachments = normalizeAttachments(raw.attachments);
    var count = num(raw.attachment_count);
    return {
      receipt_id: raw.receipt_id,
      received_at: str(raw.received_at),
      updated_at: str(raw.updated_at),
      status: str(raw.status),
      feedback_type: str(raw.feedback_type),
      iso3: str(raw.iso3),
      country: str(raw.country),
      level: str(raw.level),
      year: raw.year === null || raw.year === undefined ? null : raw.year,
      description: str(raw.description),
      source_url: str(raw.source_url),
      submitter_username: raw.submitter_username === null || raw.submitter_username === undefined ? null : str(raw.submitter_username),
      attachment_count: count !== null ? count : attachments.length,
      attachments: attachments
    };
  }

  function normalizeDetail(raw) {
    if (!raw || typeof raw !== 'object' || !isReceiptId(raw.receipt_id)) return null;
    var log = [];
    if (Array.isArray(raw.review_log)) {
      for (var i = 0; i < raw.review_log.length; i++) {
        var e = raw.review_log[i];
        if (!e || typeof e !== 'object') continue;
        log.push({
          id: e.id,
          actor_username: str(e.actor_username),
          from_status: str(e.from_status),
          to_status: str(e.to_status),
          note: str(e.note),
          created_at: str(e.created_at)
        });
      }
    }
    return {
      receipt_id: raw.receipt_id,
      received_at: str(raw.received_at),
      updated_at: str(raw.updated_at),
      status: str(raw.status),
      feedback_type: str(raw.feedback_type),
      country: str(raw.country),
      iso3: str(raw.iso3),
      level: str(raw.level),
      year: raw.year === null || raw.year === undefined ? null : raw.year,
      description: str(raw.description),
      source_url: str(raw.source_url),
      contact_email: raw.contact_email === null || raw.contact_email === undefined ? null : str(raw.contact_email),
      submitter_username: raw.submitter_username === null || raw.submitter_username === undefined ? null : str(raw.submitter_username),
      attachments: normalizeAttachments(raw.attachments),
      review_log: log
    };
  }

  function mergeUnique(existing, incoming) {
    var seen = {};
    var out = [];
    var i;
    for (i = 0; i < existing.length; i++) {
      if (!seen[existing[i].receipt_id]) {
        seen[existing[i].receipt_id] = true;
        out.push(existing[i]);
      }
    }
    for (i = 0; i < incoming.length; i++) {
      if (!seen[incoming[i].receipt_id]) {
        seen[incoming[i].receipt_id] = true;
        out.push(incoming[i]);
      }
    }
    return out;
  }

  function wipePrivate() {
    state.authorized = false;
    state.status = null;
    state.items = [];
    state.detail = null;
    state.selectedId = null;
    state.before = null;
    state.hasMore = false;
    state.listLoading = false;
    state.listError = '';
    state.detailLoading = false;
    state.detailError = '';
    state.reviewDraft = 'new';
    state.noteDraft = '';
    state.saving = false;
    state.saveMsg = '';
    state.saveError = '';
    state.downloadingId = '';
    state.downloadError = '';
    state.downloadErrorId = '';
    state.filter = '';
    state.listSeq += 1;
    state.statusSeq += 1;
    state.detailSeq += 1;
    state.reviewSeq += 1;
    state.downloadSeq += 1;
    if (state.root) {
      state.root.hidden = true;
      state.root.textContent = '';
    }
  }

  function hideForbidden() {
    wipePrivate();
  }

  function revalidateStatus() {
    if (!state.root) return;
    var seq = ++state.statusSeq;
    requestJson('GET', '/status', null, 10000).then(function (st) {
      if (seq !== state.statusSeq) return;
      if (!st || st.can_review !== true) {
        wipePrivate();
        return;
      }
      state.status = st;
      state.authorized = true;
      state.root.hidden = false;
      render();
      loadList(true);
    }).catch(function () {
      if (seq !== state.statusSeq) return;
      wipePrivate();
    });
  }

  function loadList(reset) {
    if (!state.authorized) return;
    if (!reset && (state.listLoading || !state.hasMore)) return;
    if (reset) {
      state.listSeq += 1;
      state.before = null;
      state.hasMore = false;
      state.items = [];
      state.listError = '';
    }
    var seq = state.listSeq;
    state.listLoading = true;
    render();

    var q = [];
    if (state.filter) q.push('status=' + encodeURIComponent(state.filter));
    q.push('limit=' + PAGE_LIMIT);
    if (!reset && state.before) q.push('before=' + encodeURIComponent(state.before));
    var path = '/reports' + (q.length ? '?' + q.join('&') : '');

    requestJson('GET', path, null, 15000).then(function (data) {
      if (seq !== state.listSeq || !state.authorized) return;
      var raw = data && Array.isArray(data.items) ? data.items : [];
      var items = [];
      for (var i = 0; i < raw.length; i++) {
        var item = normalizeItem(raw[i]);
        if (item) items.push(item);
      }
      state.items = reset ? items : mergeUnique(state.items, items);
      state.hasMore = raw.length >= PAGE_LIMIT;
      var lastRaw = raw[raw.length - 1];
      state.before = lastRaw && typeof lastRaw.received_at === 'string' ? lastRaw.received_at : null;
      if (!state.before) state.hasMore = false;
      state.listLoading = false;
      state.listError = '';
      render();
    }).catch(function (err) {
      if (seq !== state.listSeq) return;
      state.listLoading = false;
      if (err && err.auth) { hideForbidden(); return; }
      state.listError = err && err.status === 429 ? 'tooMany' : 'error';
      render();
    });
  }

  function fetchDetail(id, opts, seq) {
    opts = opts || {};
    return requestJson('GET', '/reports/' + encodeURIComponent(id), null, 15000).then(function (data) {
      if (!state.authorized || state.selectedId !== id || state.detailSeq !== seq) return;
      var detail = normalizeDetail(data);
      if (!detail) {
        state.detail = null;
        state.detailLoading = false;
        if (!opts.quiet) state.detailError = 'error';
        render();
        return;
      }
      state.detail = detail;
      state.detailLoading = false;
      state.detailError = '';
      if (opts.resetNote) state.noteDraft = '';
      if (!opts.keepDraft) {
        state.reviewDraft = STATUSES.indexOf(detail.status) >= 0 ? detail.status : 'new';
      }
      render();
    }).catch(function (err) {
      if (!state.authorized || state.selectedId !== id || state.detailSeq !== seq) return;
      state.detailLoading = false;
      if (err && err.auth) { hideForbidden(); return; }
      if (opts.quiet) { render(); return; }
      state.detailError = err && err.status === 404 ? 'notFound' : (err && err.status === 429 ? 'tooMany' : 'error');
      render();
    });
  }

  function openDetail(id) {
    if (!state.authorized || !isReceiptId(id)) return;
    var seq = ++state.detailSeq;
    state.reviewSeq += 1;
    state.downloadSeq += 1;
    state.selectedId = id;
    state.detail = null;
    state.detailLoading = true;
    state.detailError = '';
    state.reviewDraft = 'new';
    state.noteDraft = '';
    state.saving = false;
    state.saveMsg = '';
    state.saveError = '';
    state.downloadError = '';
    state.downloadErrorId = '';
    state.downloadingId = '';
    render();
    fetchDetail(id, { resetNote: true }, seq);
  }

  function submitReview() {
    if (!state.authorized || !state.detail || state.saving) return;
    var id = state.detail.receipt_id;
    var status = STATUSES.indexOf(state.reviewDraft) >= 0 ? state.reviewDraft : '';
    if (!status) return;
    var note = str(state.noteDraft);
    if (note.length > 2000) note = note.slice(0, 2000);
    var seq = ++state.reviewSeq;
    state.saving = true;
    state.saveMsg = '';
    state.saveError = '';
    render();

    requestJson('POST', '/reports/' + encodeURIComponent(id) + '/review', { status: status, note: note }, 15000).then(function (res) {
      if (!state.authorized || seq !== state.reviewSeq) return;
      state.saving = false;
      state.saveMsg = 'saved';
      state.saveError = '';
      var newStatus = res && STATUSES.indexOf(res.status) >= 0 ? res.status : status;
      var updated = res && typeof res.updated_at === 'string' ? res.updated_at : (state.detail ? state.detail.updated_at : '');
      if (state.detail && state.detail.receipt_id === id) {
        state.detail.status = newStatus;
        state.detail.updated_at = updated;
        state.reviewDraft = newStatus;
      }
      for (var i = 0; i < state.items.length; i++) {
        if (state.items[i].receipt_id === id) {
          state.items[i].status = newStatus;
          state.items[i].updated_at = updated;
        }
      }
      state.noteDraft = '';
      render();
      if (state.selectedId === id) {
        var dseq = ++state.detailSeq;
        fetchDetail(id, { quiet: true, keepDraft: true, resetNote: true }, dseq);
      }
    }).catch(function (err) {
      if (!state.authorized || seq !== state.reviewSeq) return;
      state.saving = false;
      if (err && err.auth) { hideForbidden(); return; }
      state.saveError = err && err.status === 429 ? 'tooMany' : 'saveFailed';
      render();
    });
  }

  function downloadAttachment(att) {
    if (!state.authorized || !att || !isAttachmentId(att.attachment_id) || state.downloadingId) return;
    var id = att.attachment_id;
    var seq = ++state.downloadSeq;
    var url;
    try { url = apiPath('/attachments/' + encodeURIComponent(id) + '/download'); }
    catch (e) {
      state.downloadError = 'downloadFailed';
      state.downloadErrorId = id;
      render();
      return;
    }
    state.downloadingId = id;
    state.downloadError = '';
    state.downloadErrorId = '';
    render();

    fetch(url, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Accept': 'application/octet-stream' }
    }).then(function (res) {
      if (res.status === 401 || res.status === 403) {
        var authErr = new Error('forbidden');
        authErr.auth = true;
        authErr.status = res.status;
        throw authErr;
      }
      if (!res.ok) {
        var err = new Error('http_' + res.status);
        err.status = res.status;
        throw err;
      }
      return res.blob();
    }, function () {
      throw new Error('network');
    }).then(function (blob) {
      if (!state.authorized || seq !== state.downloadSeq || state.downloadingId !== id) return;
      if (!blob || (typeof blob.size === 'number' && blob.size === 0)) {
        state.downloadingId = '';
        state.downloadError = 'downloadFailed';
        state.downloadErrorId = id;
        render();
        return;
      }
      state.downloadingId = '';
      var objectUrl = null;
      var URLObj = window.URL || window.webkitURL;
      try {
        objectUrl = URLObj.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = objectUrl;
        a.download = safeFilename(att.filename);
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        try { a.click(); } finally {
          setTimeout(function () {
            try { document.body.removeChild(a); } catch (e) { /* ignore */ }
            try { URLObj.revokeObjectURL(objectUrl); } catch (e) { /* ignore */ }
          }, 1500);
        }
      } catch (e) {
        if (objectUrl) { try { URLObj.revokeObjectURL(objectUrl); } catch (ignore) { /* ignore */ } }
        state.downloadError = 'downloadFailed';
        state.downloadErrorId = id;
        state.downloadingId = '';
      }
      render();
    }).catch(function (err) {
      if (!state.authorized || seq !== state.downloadSeq) return;
      state.downloadingId = '';
      if (err && err.auth) { hideForbidden(); return; }
      if (err && err.status === 429) state.downloadError = 'tooMany';
      else if (err && (err.status === 404 || err.status === 410 || err.status === 503)) state.downloadError = 'downloadExpired';
      else state.downloadError = 'downloadFailed';
      state.downloadErrorId = id;
      render();
    });
  }

  function addKV(grid, key, value) {
    var cell = el('div', 'fbr-kv');
    cell.appendChild(el('span', 'fbr-kv__k', key));
    cell.appendChild(el('span', 'fbr-kv__v', value));
    grid.appendChild(cell);
  }

  function renderCard(item) {
    var card = el('article', 'fbr-card');
    var top = el('div', 'fbr-card__top');
    top.appendChild(el('code', 'fbr-id', item.receipt_id));
    top.appendChild(el('span', 'fbr-badge', statusLabel(item.status)));
    card.appendChild(top);

    var meta = [typeLabel(item.feedback_type)];
    var place = [];
    if (item.country) place.push(item.country);
    if (item.iso3) place.push(item.iso3);
    if (place.length) meta.push(place.join(' · '));
    if (item.level) meta.push(levelLabel(item.level));
    if (item.year !== null && item.year !== undefined && item.year !== '') meta.push(String(item.year));
    card.appendChild(el('div', 'fbr-muted', meta.join(' · ')));

    card.appendChild(el('p', 'fbr-desc', item.description ? item.description : t('noDescription')));

    var foot = el('div', 'fbr-card__foot');
    var bits = [t('received') + ': ' + fmtDate(item.received_at)];
    if (item.attachment_count > 0) bits.push(t('attachments') + ': ' + item.attachment_count);
    if (item.submitter_username) bits.push(t('submitter') + ': ' + item.submitter_username);
    foot.appendChild(el('span', 'fbr-muted', bits.join(' · ')));
    foot.appendChild(button(t('details'), 'fbr-btn fbr-btn--sm fbr-btn--primary', function () {
      openDetail(item.receipt_id);
    }));
    card.appendChild(foot);
    return card;
  }

  function renderList(box) {
    var bar = el('div', 'fbr-toolbar');
    var filterWrap = el('label', 'fbr-row');
    filterWrap.appendChild(el('span', 'fbr-muted', t('filter')));
    var sel = el('select', 'fbr-select');
    sel.id = 'fbr-filter';
    sel.setAttribute('aria-label', t('filter'));
    var optAll = el('option', '', t('all'));
    optAll.value = '';
    sel.appendChild(optAll);
    for (var i = 0; i < STATUSES.length; i++) {
      var s = STATUSES[i];
      var o = el('option', '', statusLabel(s));
      o.value = s;
      sel.appendChild(o);
    }
    sel.value = state.filter;
    sel.addEventListener('change', function () {
      state.filter = STATUSES.indexOf(sel.value) >= 0 ? sel.value : '';
      state.selectedId = null;
      state.detail = null;
      loadList(true);
    });
    filterWrap.appendChild(sel);
    bar.appendChild(filterWrap);
    if (state.listLoading && state.items.length) {
      bar.appendChild(el('span', 'fbr-muted', t('loading')));
    }
    box.appendChild(bar);

    if (state.listError) {
      var err = el('p', 'fbr-error', t(state.listError));
      err.setAttribute('role', 'alert');
      box.appendChild(err);
    }

    if (state.listLoading && !state.items.length) {
      box.appendChild(el('p', 'fbr-muted', t('loading')));
    } else if (!state.items.length) {
      if (!state.listError) box.appendChild(el('p', 'fbr-muted', t('empty')));
    } else {
      var list = el('div', 'fbr-list');
      for (var j = 0; j < state.items.length; j++) list.appendChild(renderCard(state.items[j]));
      box.appendChild(list);
    }

    if (state.hasMore && !state.listLoading) {
      box.appendChild(button(t('loadMore'), 'fbr-btn', function () { loadList(false); }));
    }
  }

  function renderDetail(box) {
    var d = el('div', 'fbr-detail');
    var top = el('div', 'fbr-toolbar');
    top.appendChild(button('← ' + t('back'), 'fbr-btn fbr-btn--sm', function () {
      state.detailSeq += 1;
      state.reviewSeq += 1;
      state.downloadSeq += 1;
      state.selectedId = null;
      state.detail = null;
      state.detailError = '';
      state.detailLoading = false;
      state.saving = false;
      state.saveMsg = '';
      state.saveError = '';
      state.downloadError = '';
      state.downloadErrorId = '';
      state.downloadingId = '';
      render();
    }));
    d.appendChild(top);

    var id = state.selectedId;
    if (state.detailLoading) {
      d.appendChild(el('p', 'fbr-muted', t('loading')));
      box.appendChild(d);
      return;
    }
    if (state.detailError) {
      var err = el('p', 'fbr-error', t(state.detailError));
      err.setAttribute('role', 'alert');
      d.appendChild(err);
      d.appendChild(button(t('refresh'), 'fbr-btn fbr-btn--sm', function () {
        var seq = ++state.detailSeq;
        state.detailError = '';
        state.detailLoading = true;
        state.detail = null;
        render();
        fetchDetail(id, { keepDraft: true }, seq);
      }));
      box.appendChild(d);
      return;
    }
    if (!state.detail) {
      d.appendChild(el('p', 'fbr-muted', t('loading')));
      box.appendChild(d);
      return;
    }

    var det = state.detail;
    var head = el('div', 'fbr-card__top');
    head.appendChild(el('code', 'fbr-id', det.receipt_id || id));
    head.appendChild(el('span', 'fbr-badge', statusLabel(det.status)));
    d.appendChild(head);

    var grid = el('div', 'fbr-grid');
    addKV(grid, t('type'), typeLabel(det.feedback_type));
    addKV(grid, t('country'), det.country || '—');
    addKV(grid, t('iso3'), det.iso3 || '—');
    addKV(grid, t('level'), det.level ? levelLabel(det.level) : '—');
    addKV(grid, t('year'), det.year !== null && det.year !== undefined && det.year !== '' ? String(det.year) : '—');
    addKV(grid, t('received'), fmtDate(det.received_at));
    addKV(grid, t('updated'), fmtDate(det.updated_at));
    addKV(grid, t('submitter'), det.submitter_username || '—');
    addKV(grid, t('contact'), det.contact_email || '—');
    d.appendChild(grid);

    d.appendChild(el('h3', 'fbr-label', t('description')));
    d.appendChild(el('div', 'fbr-body', det.description ? det.description : t('noDescription')));

    d.appendChild(el('h3', 'fbr-label', t('sourceUrl')));
    var safe = safeHttpUrl(det.source_url);
    if (safe) {
      var link = el('a', 'fbr-body', safe);
      link.href = safe;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.referrerPolicy = 'no-referrer';
      d.appendChild(link);
    } else {
      d.appendChild(el('div', 'fbr-body', det.source_url ? det.source_url : '—'));
    }

    d.appendChild(el('h3', 'fbr-label', t('attachments')));
    if (!det.attachments.length) {
      d.appendChild(el('p', 'fbr-muted', t('noAttachments')));
    } else {
      for (var i = 0; i < det.attachments.length; i++) {
        (function (att) {
          var row = el('div', 'fbr-att');
          var info = el('div');
          info.appendChild(el('div', '', att.filename || 'attachment'));
          var sub = [formatBytes(att.size_bytes)];
          if (att.content_type) sub.push(att.content_type);
          if (att.sha256) sub.push('sha256 ' + att.sha256.slice(0, 12) + '…');
          info.appendChild(el('div', 'fbr-muted', sub.join(' · ')));
          row.appendChild(info);
          var dl = button(state.downloadingId === att.attachment_id ? t('loading') : t('download'), 'fbr-btn fbr-btn--sm', function () {
            downloadAttachment(att);
          });
          dl.disabled = !!state.downloadingId;
          row.appendChild(dl);
          d.appendChild(row);
          if (state.downloadErrorId === att.attachment_id && state.downloadError) {
            var derr = el('p', 'fbr-error', t(state.downloadError));
            derr.setAttribute('role', 'alert');
            d.appendChild(derr);
          }
        })(det.attachments[i]);
      }
    }

    d.appendChild(el('h3', 'fbr-label', t('status')));
    var form = el('div', 'fbr-field');
    var sel = el('select', 'fbr-select');
    sel.id = 'fbr-review-status';
    sel.setAttribute('aria-label', t('status'));
    for (var k = 0; k < STATUSES.length; k++) {
      var so = el('option', '', statusLabel(STATUSES[k]));
      so.value = STATUSES[k];
      sel.appendChild(so);
    }
    sel.value = STATUSES.indexOf(state.reviewDraft) >= 0 ? state.reviewDraft : 'new';
    sel.disabled = state.saving;
    sel.addEventListener('change', function () {
      state.reviewDraft = STATUSES.indexOf(sel.value) >= 0 ? sel.value : 'new';
    });
    form.appendChild(sel);
    d.appendChild(form);

    var noteLabel = el('label', 'fbr-label', t('note'));
    noteLabel.setAttribute('for', 'fbr-review-note');
    d.appendChild(noteLabel);
    var ta = el('textarea', 'fbr-textarea');
    ta.id = 'fbr-review-note';
    ta.maxLength = 2000;
    ta.placeholder = t('notePlaceholder');
    ta.value = state.noteDraft;
    ta.disabled = state.saving;
    var countEl = el('span', 'fbr-muted', t('charCount', { n: state.noteDraft.length }));
    ta.addEventListener('input', function () {
      var v = ta.value;
      if (v.length > 2000) v = v.slice(0, 2000);
      if (v !== ta.value) ta.value = v;
      state.noteDraft = v;
      countEl.textContent = t('charCount', { n: v.length });
    });
    d.appendChild(ta);
    d.appendChild(countEl);

    var actions = el('div', 'fbr-row');
    actions.style.marginTop = '8px';
    var save = button(state.saving ? t('saving') : t('save'), 'fbr-btn fbr-btn--primary', function () {
      submitReview();
    });
    save.disabled = state.saving;
    actions.appendChild(save);
    if (state.saveMsg === 'saved') {
      var ok = el('span', 'fbr-ok', t('saved'));
      ok.setAttribute('role', 'status');
      actions.appendChild(ok);
    }
    if (state.saveError) {
      var se = el('span', 'fbr-error', t(state.saveError));
      se.setAttribute('role', 'alert');
      actions.appendChild(se);
    }
    d.appendChild(actions);

    d.appendChild(el('h3', 'fbr-label', t('reviewLog')));
    if (!det.review_log.length) {
      d.appendChild(el('p', 'fbr-muted', t('noLog')));
    } else {
      var ul = el('ul', 'fbr-log');
      for (var r = 0; r < det.review_log.length; r++) {
        var entry = det.review_log[r];
        var li = el('li');
        var line = fmtDate(entry.created_at);
        if (entry.actor_username) line += ' · ' + t('by') + ' ' + entry.actor_username;
        line += ' · ' + statusLabel(entry.from_status) + ' → ' + statusLabel(entry.to_status);
        li.appendChild(el('div', 'fbr-muted', line));
        if (entry.note) li.appendChild(el('div', 'fbr-body', entry.note));
        ul.appendChild(li);
      }
      d.appendChild(ul);
    }

    box.appendChild(d);
  }

  function render() {
    var root = state.root;
    if (!root || !state.authorized) return;
    root.textContent = '';
    var box = el('div', 'fbr');
    var head = el('div', 'fbr-head');
    head.appendChild(el('h2', 'fbr-title', t('title')));
    var refreshBtn = button(t('refresh'), 'fbr-btn fbr-btn--sm', function () {
      if (state.selectedId) {
        var id = state.selectedId;
        var seq = ++state.detailSeq;
        state.detailLoading = true;
        state.detailError = '';
        state.detail = null;
        state.saveMsg = '';
        state.saveError = '';
        render();
        fetchDetail(id, { keepDraft: true }, seq);
      } else {
        loadList(true);
      }
    });
    refreshBtn.disabled = state.listLoading || state.detailLoading || state.saving || !!state.downloadingId;
    head.appendChild(refreshBtn);
    box.appendChild(head);
    box.appendChild(el('p', 'fbr-sub', t('subtitle')));
    if (state.selectedId) renderDetail(box); else renderList(box);
    root.appendChild(box);
  }

  function start(root) {
    if (!root) return;
    if (root.__gtamapFeedbackReviewMounted) return;
    root.__gtamapFeedbackReviewMounted = true;
    root.hidden = true;
    state.root = root;
    state.lang = getLang();
    injectStyle();
    if (!document.__gtamapFeedbackReviewLangBound) {
      document.__gtamapFeedbackReviewLangBound = true;
      document.addEventListener('gtamap:langchange', function () {
        state.lang = getLang();
        if (state.authorized) render();
      });
    }
    if (typeof window !== 'undefined' && window.addEventListener && !window.__gtamapFeedbackReviewPageBound) {
      window.__gtamapFeedbackReviewPageBound = true;
      window.addEventListener('pagehide', function () {
        if (!state.root) return;
        wipePrivate();
        state.revalidateOnShow = true;
      });
      window.addEventListener('pageshow', function (ev) {
        if (!state.root) return;
        if (ev && ev.persisted) {
          wipePrivate();
          state.revalidateOnShow = true;
        }
        if (state.revalidateOnShow) {
          state.revalidateOnShow = false;
          revalidateStatus();
        }
      });
    }
    state.revalidateOnShow = false;
    revalidateStatus();
  }

  function boot() {
    var root = document.getElementById(MOUNT_ID);
    if (root) start(root);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
