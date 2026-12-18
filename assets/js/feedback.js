/*!
 * GTAmap · Feedback & data lead submission
 * Optional sign-in; anonymous chunked uploads to /api/community/feedback.
 * All new interface strings for the nine site languages live in this file.
 */
(function () {
  'use strict';

  var API = {
    base: '/api/community/feedback',
    status: '/api/community/feedback/status',
    uploads: '/api/community/feedback/uploads',
    me: '/api/community/me',
    login: '/login'
  };

  var DEFAULT_LIMITS = {
    maxFiles: 3,
    maxFileBytes: 4194304,
    maxTotalBytes: 8388608,
    chunkSize: 524288,
    maxDescriptionChars: 5000
  };

  var DEFAULT_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'txt', 'csv', 'json', 'geojson', 'zip'];
  var DEFAULT_TYPES = ['data_error', 'missing', 'boundary', 'attribute', 'feature', 'other'];
  var LANGS = ['en', 'zh', 'ja', 'fr', 'ko', 'pt', 'de', 'hi', 'es'];
  var LOCALES = { en: 'en-US', zh: 'zh-CN', ja: 'ja-JP', fr: 'fr-FR', ko: 'ko-KR', pt: 'pt-BR', de: 'de-DE', hi: 'hi-IN', es: 'es-ES' };
  var STORAGE_DRAFT = 'gtamap.lead.draft.v2';
  var STORAGE_RECEIPTS = 'gtamap.lead.receipts.v1';
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;

  var I18N = {};
  I18N.en = {
    title: "Feedback and data leads · GTAmap",
    metaDesc: "Submit data corrections, missing-year reports and evidence files to GTAmap. Attach files or write a description, add the country, year and source, and receive a submission receipt.",
    skip: "Skip to the feedback form",
    heroTitle: "Feedback and data leads",
    heroLead: "Found a wrong boundary, a missing year or another data problem? Attach a file or write a description — either one is enough. Add the country, year and source to help us verify it faster.",
    tip1: "Attach evidence: screenshots, documents, spreadsheets or geodata.",
    tip2: "Add context: country, year, administrative level and an official source link.",
    tip3: "Write one sentence: what is wrong, what it should be, and why.",
    filesLegend: "Evidence files", optional: "optional",
    fileHint: "Submit files only, text only, or both. Up to {files} files, {size} each ({total} total).",
    fileTypes: "Accepted formats: {list}.",
    fileAdvice: "For Shapefiles, zip .shp, .shx, .dbf and .prj first. Over a limit? Add a source URL and describe it in the text.",
    dropTitle: "Drag and drop files here", chooseFiles: "Choose files", fileListLabel: "Selected files", removeFile: "Remove {name}",
    textLegend: "Description or lead details", textOptional: "optional when files are attached", textRequired: "required when no files are attached",
    textHint: "Describe what is wrong and what you expect. Include any detail that is not visible in the files.",
    textPlaceholder: "Current state: …\nWhat it should be: …\nSource or evidence: …", counter: "{n} / {max} characters",
    detailsLegend: "Context", typeLabel: "Category", typeHint: "Choose the closest match; data corrections are reviewed first.",
    typeData: "Data correction", typeMissing: "Missing country or year", typeBoundary: "Inaccurate boundary",
    typeAttribute: "Attribute or code error", typeFeature: "Feature suggestion", typeOther: "Other",
    countryLabel: "Country or territory", countryPlaceholder: "ISO3 or name, e.g. BRA / Brazil",
    countryHint: "Search by name or ISO3. You can also type a name that is not listed.",
    countryMatch: "Recognised: {name} ({iso3})", countryNoMatch: "No ISO3 match — the name will still be sent.",
    levelLabel: "Administrative level", levelNone: "Not specified", levelAdm0: "ADM0 · country/territory",
    levelAdm1: "ADM1 · province/state/region", levelAdm2: "ADM2 · municipality/district",
    yearLabel: "Year", yearPlaceholder: "e.g. 2025", sourceLabel: "Source URL", sourcePlaceholder: "https://official-statistics.example/…",
    sourceHint: "A government statistics office, official gazette or authoritative dataset page.",
    contactLabel: "Email for follow-up", contactPlaceholder: "you@example.org",
    contactHint: "Optional. Used only to ask about this lead; never published.",
    consentLabel: "I license only my original contribution under CC BY 4.0 if accepted and published. Third-party content is not relicensed and keeps its upstream terms; I share it for verification only where permitted. Receipts, email and attachments are not public just by submitting.",
    submit: "Submit lead", submitting: "Submitting…", uploading: "Uploading file {current} of {total} · {percent}%", reset: "Clear form",
    draftHint: "Drafts save only your description and selected options in this browser. Source URLs, contact details and files are not saved; re-enter them after reload.",
    draftRestored: "Draft restored: description and selected options only. Source URLs, contact details and files are not saved.",
    contextNote: "Loaded from the link: {summary}", resetConfirm: "Clear all fields and attached files?", retry: "Retry", signIn: "Sign in",
    authChecking: "Checking sign-in status…", authSignedIn: "Signed in as {username}.", authSignedInUnknown: "Signed in to your account.", authGuestTitle: "Sign in is optional",
    authGuestDesc: "No account is needed. Sign in only if you want this lead linked to your username.",
    authUnavailableTitle: "Submissions are temporarily unavailable", authUnavailableDesc: "You can still write a draft. Please try again shortly.",
    authCheckErrorDesc: "Could not check sign-in status. You can still try to submit; sign in is optional.",
    errSummary: "Please fix the following before submitting", errNeedContent: "Attach at least one file or write a description.",
    errSourceOnly: "A source link alone is not enough. Add a short description or attach a file.",
    errTextLong: "Description is too long ({n} / {max} characters).", errSource: "Enter a valid http(s) source URL.",
    errYear: "Enter a whole year from 1900 to 2100.", errEmail: "Enter a valid email address.",
    errConsent: "Please confirm you may share this submission under these terms.",
    errFileTooLarge: "\"{name}\" is {size}; the limit is {max} per file.", errFileEmpty: "\"{name}\" is empty.",
    errFileType: "\"{name}\" is not an accepted file type.", errTooManyFiles: "You can attach at most {max} files.",
    errTotalSize: "The attached files total {size}; the limit is {max}.", errFileDuplicate: "\"{name}\" is already attached.",
    errServerField: "Please check this field.",
    resSuccessTitle: "Lead received", resSuccessBody: "Thank you. Keep the receipt ID; save the private receipt to keep access to it later.",
    resReceiptId: "Receipt ID", resReceivedAt: "Received", resCategory: "Category", resContextLabel: "Context",
    resFiles: "Files", resNoFiles: "Text only",
    resPrivateNote: "The private receipt file contains the access token you generated. Keep it private; this page does not store it permanently.",
    resCopyReceipt: "Copy receipt", resSaveReceipt: "Save private receipt", resSubmitAnother: "Submit another",
    resRetry: "Retry submission", resLogin: "Sign in in a new tab",
    resReadyAfterLogin: "Signed in as {username}. Your text and files are still here — click Submit lead again.",
    resErrorTitle: "Submission failed — your input is still here", resLoginTitle: "Sign in required",
    resLoginBody: "Your session is missing or expired. Your text and selected files are still on this page. Sign in in a new tab, return here and submit again.",
    resRateBody: "Too many submissions. Wait {seconds} seconds and try again. Your input is still here.",
    resTooLargeBody: "The upload exceeds the size limit ({max}). Remove or reduce files and try again. Your input is still here.",
    resTooManyBody: "Attach at most {max} files and try again. Your input is still here.",
    resTypeBody: "One or more files have a type or content that is not accepted. Remove them and try again. Your input is still here.",
    resAttachmentBody: "The file upload could not finish. Your text and selected files are still here; click Retry submission to resume.",
    resForbiddenBody: "This account or service cannot submit leads right now. Your input is still here.",
    resUnavailableBody: "The submission service is temporarily unavailable. Your input is still here; please retry shortly.",
    resNetworkBody: "Check your connection and try again. Your input is still here.",
    resInvalidBody: "The server rejected part of the submission. Check the fields below and try again. Your input is still here.",
    resGenericBody: "Something went wrong. Your input is still here; please try again.",
    historySummary: "My recent submissions", historyNote: "Receipt records are stored in this browser only. They contain no access tokens. Export them if you need a copy.",
    historyExport: "Export receipts", historyClear: "Clear history", historyEmpty: "No submissions yet.",
    historyClearConfirm: "Clear all receipts saved in this browser?", toastCopied: "Receipt copied.",
    toastCopyFailed: "Could not copy automatically. Select the receipt text and copy it.",
    toastHistoryCleared: "History cleared.", toastFormCleared: "Form cleared.",
    noScript: "This page needs JavaScript to upload files and submit a lead."
  };
  I18N.zh = {
    title: "反馈与数据线索 · GTAmap",
    metaDesc: "向 GTAmap 提交数据纠错、缺少年份报告和证据文件。可仅上传文件或仅填写文字，补充国家、年份与来源后提交并获取回执。",
    skip: "跳到反馈表单", heroTitle: "反馈与数据线索",
    heroLead: "发现边界有误、缺少年份或其他数据问题？上传文件或填写说明均可，二者选一即可。补充国家、年份和来源，能帮助我们更快核实。",
    tip1: "附上证据：截图、文档、表格或地理数据。", tip2: "补充背景：国家、年份、行政层级和官方来源链接。",
    tip3: "用一句话说明：哪里不对、应该是什么、依据是什么。",
    filesLegend: "证据文件", optional: "可选",
    fileHint: "可仅传文件、仅填文字，或两者都提供。最多 {files} 个文件，单个不超过 {size}，总计不超过 {total}。",
    fileTypes: "支持格式：{list}。",
    fileAdvice: "Shapefile 请先将 .shp、.shx、.dbf、.prj 打包为 ZIP。超出限制时，可填写数据源链接并在文字中说明。",
    dropTitle: "将文件拖到此处", chooseFiles: "选择文件", fileListLabel: "已选文件", removeFile: "移除 {name}",
    textLegend: "问题描述或线索详情", textOptional: "已附文件时可选", textRequired: "未附文件时必填",
    textHint: "说明哪里不对、期望结果是什么。文件中看不出的细节也请写在这里。",
    textPlaceholder: "当前情况：…\n应该是什么：…\n来源或证据：…", counter: "{n} / {max} 字符",
    detailsLegend: "上下文信息", typeLabel: "类别", typeHint: "选择最接近的一项；数据纠错会优先审核。",
    typeData: "数据纠错", typeMissing: "缺少国家或年份", typeBoundary: "边界不准确",
    typeAttribute: "属性或代码错误", typeFeature: "功能建议", typeOther: "其他",
    countryLabel: "国家或地区", countryPlaceholder: "ISO3 或名称，如 BRA / 巴西",
    countryHint: "可按名称或 ISO3 搜索，也可以输入列表中未出现的名称。",
    countryMatch: "已识别：{name}（{iso3}）", countryNoMatch: "未匹配到 ISO3，名称仍会随线索提交。",
    levelLabel: "行政层级", levelNone: "未指定", levelAdm0: "ADM0 · 国家/地区",
    levelAdm1: "ADM1 · 省/州/地区", levelAdm2: "ADM2 · 市/县/区",
    yearLabel: "年份", yearPlaceholder: "如 2025", sourceLabel: "来源链接", sourcePlaceholder: "https://official-statistics.example/…",
    sourceHint: "政府统计部门、官方公报或权威数据集的页面链接。",
    contactLabel: "联系邮箱", contactPlaceholder: "you@example.org", contactHint: "可选。仅用于就本条线索联系你，不会公开。",
    consentLabel: "我仅对本人原创贡献授权：如获采纳并公开，按 CC BY 4.0 许可。第三方内容不另行重许可，仍适用其上游条款；我仅在获准范围内为核验而提交。私密回执、联系邮箱和附件不会仅因提交而自动公开。",
    submit: "提交线索", submitting: "正在提交…", uploading: "正在上传第 {current}/{total} 个文件 · {percent}%", reset: "清空表单",
    draftHint: "草稿仅在本浏览器保存说明和所选项；网址、联系方式和文件不会保存，刷新后需重新填写。",
    draftRestored: "草稿仅恢复说明和所选项；网址、联系方式和文件不会保存。",
    contextNote: "已从链接带入：{summary}", resetConfirm: "清空所有字段和已选文件？", retry: "重试", signIn: "登录",
    authChecking: "正在检查登录状态…", authSignedIn: "已登录为 {username}。", authSignedInUnknown: "已登录账号。", authGuestTitle: "登录为可选",
    authGuestDesc: "无需账号即可提交；登录后线索会关联到你的用户名。",
    authUnavailableTitle: "暂不可提交", authUnavailableDesc: "你仍可填写草稿，请稍后重试。",
    authCheckErrorDesc: "无法检查登录状态。你仍可尝试提交；登录为可选。",
    errSummary: "提交前请先修正以下问题", errNeedContent: "请至少上传一个文件或填写一段说明。",
    errSourceOnly: "仅填写来源链接还不够，请补充简短说明或上传文件。",
    errTextLong: "说明过长（{n} / {max} 字符）。", errSource: "请输入有效的 http(s) 来源链接。",
    errYear: "请输入 1900 至 2100 之间的整数年份。", errEmail: "请输入有效的邮箱地址。",
    errConsent: "请确认你有权按上述条款分享本次提交。", errFileTooLarge: "“{name}”为 {size}，单个文件上限为 {max}。",
    errFileEmpty: "“{name}”是空文件。", errFileType: "“{name}”的文件类型不受支持。",
    errTooManyFiles: "最多只能上传 {max} 个文件。", errTotalSize: "已选文件总计 {size}，上限为 {max}。",
    errFileDuplicate: "“{name}”已在列表中。", errServerField: "请检查此字段。",
    resSuccessTitle: "线索已收到", resSuccessBody: "感谢提交。请保留回执编号；如需日后查看回执，请保存私有回执文件。",
    resReceiptId: "回执编号", resReceivedAt: "接收时间", resCategory: "类别", resContextLabel: "上下文",
    resFiles: "文件", resNoFiles: "仅文字",
    resPrivateNote: "私有回执文件包含你生成的回执访问令牌，请妥善保管；本页面不会永久保存该令牌。",
    resCopyReceipt: "复制回执", resSaveReceipt: "保存私有回执", resSubmitAnother: "再提交一条",
    resRetry: "重试提交", resLogin: "在新标签页登录",
    resReadyAfterLogin: "已登录为 {username}。你的文字和文件仍在，请再次点击“提交线索”。",
    resErrorTitle: "提交失败——你的输入仍保留在此", resLoginTitle: "需要登录",
    resLoginBody: "会话缺失或已过期。你的文字和已选文件仍在本页；请在新标签页登录，返回后重新提交。",
    resRateBody: "提交过于频繁，请等待 {seconds} 秒后重试。你的输入仍保留在此。",
    resTooLargeBody: "上传内容超过大小限制（{max}）。请移除或减小文件后重试，你的输入仍保留在此。",
    resTooManyBody: "最多只能附 {max} 个文件，请调整后重试。你的输入仍保留在此。",
    resTypeBody: "有一个或多个文件的类型或内容不被接受，请移除后重试。你的输入仍保留在此。",
    resAttachmentBody: "文件上传未能完成。你的文字和已选文件仍保留在此，点击“重试提交”可继续上传。",
    resForbiddenBody: "当前账号或服务无法提交线索。你的输入仍保留在此。",
    resUnavailableBody: "提交服务暂时不可用。你的输入仍保留在此，请稍后重试。",
    resNetworkBody: "请检查网络连接后重试。你的输入仍保留在此。",
    resInvalidBody: "服务器拒绝了部分提交内容，请检查下方字段后重试。你的输入仍保留在此。",
    resGenericBody: "提交未完成。你的输入仍保留在此，请重试。",
    historySummary: "我最近提交的回执", historyNote: "回执记录仅保存在本浏览器中，不含访问令牌。需要备份时可导出。",
    historyExport: "导出回执记录", historyClear: "清空记录", historyEmpty: "暂无提交记录。",
    historyClearConfirm: "清空本浏览器中保存的全部回执记录？", toastCopied: "回执已复制。",
    toastCopyFailed: "无法自动复制，请手动选择回执文字复制。", toastHistoryCleared: "历史记录已清空。",
    toastFormCleared: "表单已清空。", noScript: "上传文件和提交线索需要启用 JavaScript。"
  };
  I18N.ja = {
    title: "フィードバックとデータ情報 · GTAmap",
    metaDesc: "GTAmap にデータ修正、欠落年報、証拠ファイルを送信できます。ファイルのみ・テキストのみのどちらでも可。国・年・出典を添えて送信すると受領票が発行されます。",
    skip: "フィードバックフォームへ移動", heroTitle: "フィードバックとデータ情報",
    heroLead: "境界の誤り、欠落した年、その他のデータ問題を見つけましたか？ファイルを添付するか説明を書くだけで送信できます（どちらか一方で可）。国・年・出典があると確認が早くなります。",
    tip1: "証拠を添付：スクリーンショット、文書、表計算、地理データ。",
    tip2: "背景を記入：国、年、行政レベル、公式の出典リンク。",
    tip3: "一文で説明：何が誤りで、どうあるべきか、その根拠。",
    filesLegend: "証拠ファイル", optional: "任意",
    fileHint: "ファイルのみ・テキストのみ・両方のいずれでも送信できます。最大 {files} ファイル、各 {size}、合計 {total} まで。",
    fileTypes: "対応形式：{list}。",
    fileAdvice: "Shapefile は .shp・.shx・.dbf・.prj を ZIP にまとめてください。上限を超える場合は出典 URL を書き、テキストで説明してください。",
    dropTitle: "ここにファイルをドラッグ＆ドロップ", chooseFiles: "ファイルを選択",
    fileListLabel: "選択したファイル", removeFile: "{name} を削除",
    textLegend: "説明または情報の詳細", textOptional: "ファイル添付時は任意", textRequired: "ファイルなしの場合は必須",
    textHint: "何が誤りで、どうあるべきかを記入してください。ファイルでは分からない点も含めてください。",
    textPlaceholder: "現在の状態：…\nあるべき姿：…\n出典または証拠：…", counter: "{n} / {max} 文字",
    detailsLegend: "コンテキスト", typeLabel: "カテゴリ", typeHint: "最も近いものを選択してください。データ修正を優先して確認します。",
    typeData: "データ修正", typeMissing: "国または年の欠落", typeBoundary: "境界が不正確",
    typeAttribute: "属性またはコードの誤り", typeFeature: "機能提案", typeOther: "その他",
    countryLabel: "国または地域", countryPlaceholder: "ISO3 または名称（例：BRA / ブラジル）",
    countryHint: "名称または ISO3 で検索できます。一覧にない名称も入力できます。",
    countryMatch: "認識しました：{name}（{iso3}）", countryNoMatch: "ISO3 は一致しませんが、名称は送信されます。",
    levelLabel: "行政レベル", levelNone: "指定なし", levelAdm0: "ADM0 · 国/地域",
    levelAdm1: "ADM1 · 州/県/地域", levelAdm2: "ADM2 · 市/郡/区",
    yearLabel: "年", yearPlaceholder: "例：2025", sourceLabel: "出典 URL", sourcePlaceholder: "https://official-statistics.example/…",
    sourceHint: "政府統計機関、官報、または信頼できるデータセットのページ。",
    contactLabel: "連絡先メール", contactPlaceholder: "you@example.org",
    contactHint: "任意。この情報について確認する場合のみ使用し、公開しません。",
    consentLabel: "私は自分のオリジナル部分のみを許諾します。採用・公開された場合は CC BY 4.0 とします。第三者の内容は再許諾せず、上流の条件が適用されます。許可された範囲でのみ検証用に共有します。受領票、メール、添付ファイルは送信しただけでは公開されません。",
    submit: "情報を送信", submitting: "送信中…", uploading: "ファイル {current}/{total} をアップロード中 · {percent}%", reset: "フォームをクリア",
    draftHint: "下書きはこのブラウザーに説明と選択項目のみを保存します。URL、連絡先、ファイルは保存されないため、再読み込み後に再入力してください。",
    draftRestored: "復元したのは説明と選択項目のみです。URL、連絡先、ファイルは保存されません。",
    contextNote: "リンクから読み込み：{summary}", resetConfirm: "すべての項目と添付ファイルをクリアしますか？", retry: "再試行", signIn: "ログイン",
    authChecking: "ログイン状態を確認中…", authSignedIn: "{username} でログイン中。", authSignedInUnknown: "アカウントでログイン中。", authGuestTitle: "ログインは任意です",
    authGuestDesc: "アカウントなしでも送信できます。ログインするとユーザー名に紐付けられます。",
    authUnavailableTitle: "現在送信できません", authUnavailableDesc: "下書きは作成できます。しばらくしてから再試行してください。",
    authCheckErrorDesc: "ログイン状態を確認できませんでした。送信は試せます。ログインは任意です。",
    errSummary: "送信前に次の点を修正してください", errNeedContent: "ファイルを1つ以上添付するか、説明を入力してください。",
    errSourceOnly: "出典リンクだけでは送信できません。短い説明を書くか、ファイルを添付してください。",
    errTextLong: "説明が長すぎます（{n} / {max} 文字）。", errSource: "有効な http(s) の出典 URL を入力してください。",
    errYear: "1900〜2100 の整数で年を入力してください。", errEmail: "有効なメールアドレスを入力してください。",
    errConsent: "上記の条件で本送信を共有してよいことを確認してください。",
    errFileTooLarge: "「{name}」は {size} です。1ファイルの上限は {max} です。", errFileEmpty: "「{name}」は空のファイルです。",
    errFileType: "「{name}」は対応していないファイル形式です。", errTooManyFiles: "添付できるファイルは最大 {max} 個です。",
    errTotalSize: "添付ファイルの合計は {size} です。上限は {max} です。", errFileDuplicate: "「{name}」はすでに添付されています。",
    errServerField: "この項目を確認してください。",
    resSuccessTitle: "情報を受け付けました",
    resSuccessBody: "ありがとうございます。受領 ID を控え、後で参照する必要がある場合は非公開の受領ファイルを保存してください。",
    resReceiptId: "受領 ID", resReceivedAt: "受付日時", resCategory: "カテゴリ", resContextLabel: "コンテキスト",
    resFiles: "ファイル", resNoFiles: "テキストのみ",
    resPrivateNote: "非公開の受領ファイルには、あなたが生成したアクセストークンが含まれます。他人に見せず保管してください。このページはトークンを永続保存しません。",
    resCopyReceipt: "受領票をコピー", resSaveReceipt: "非公開の受領ファイルを保存", resSubmitAnother: "続けて送信",
    resRetry: "送信を再試行", resLogin: "新しいタブでログイン",
    resReadyAfterLogin: "{username} でログインしました。テキストとファイルはそのままです。「情報を送信」をもう一度押してください。",
    resErrorTitle: "送信できませんでした — 入力内容は残っています", resLoginTitle: "ログインが必要です",
    resLoginBody: "セッションが無いか期限切れです。テキストと選択したファイルはこのページに残っています。新しいタブでログインし、戻ってから再送信してください。",
    resRateBody: "送信回数が多すぎます。{seconds} 秒待ってから再試行してください。入力内容は残っています。",
    resTooLargeBody: "アップロードがサイズ上限（{max}）を超えています。ファイルを減らすか小さくして再試行してください。入力内容は残っています。",
    resTooManyBody: "添付は最大 {max} ファイルです。調整して再試行してください。入力内容は残っています。",
    resTypeBody: "種類または内容が受け付けられないファイルがあります。削除して再試行してください。入力内容は残っています。",
    resAttachmentBody: "ファイルのアップロードを完了できませんでした。テキストと選択したファイルは残っています。「送信を再試行」を押して続行してください。",
    resForbiddenBody: "このアカウントまたはサービスでは現在送信できません。入力内容は残っています。",
    resUnavailableBody: "送信サービスは一時的に利用できません。入力内容は残っています。しばらくしてから再試行してください。",
    resNetworkBody: "接続を確認して再試行してください。入力内容は残っています。",
    resInvalidBody: "送信内容の一部がサーバーに拒否されました。下の項目を確認して再試行してください。入力内容は残っています。",
    resGenericBody: "問題が発生しました。入力内容は残っています。再試行してください。",
    historySummary: "最近の送信", historyNote: "受領記録はこのブラウザーにのみ保存され、アクセストークンは含みません。必要な場合はエクスポートしてください。",
    historyExport: "受領記録をエクスポート", historyClear: "履歴をクリア", historyEmpty: "まだ送信はありません。",
    historyClearConfirm: "このブラウザーに保存された受領記録をすべて削除しますか？", toastCopied: "受領票をコピーしました。",
    toastCopyFailed: "自動コピーに失敗しました。受領票の文字を選択してコピーしてください。",
    toastHistoryCleared: "履歴をクリアしました。", toastFormCleared: "フォームをクリアしました。",
    noScript: "ファイルのアップロードと送信には JavaScript を有効にしてください。"
  };
  I18N.fr = {
    title: "Retours et signalements de données · GTAmap",
    metaDesc: "Envoyez à GTAmap des corrections de données, des signalements d’années manquantes et des fichiers justificatifs. Joignez des fichiers ou rédigez un texte, ajoutez pays, année et source, puis recevez un accusé.",
    skip: "Aller au formulaire de retour", heroTitle: "Retours et signalements de données",
    heroLead: "Une limite incorrecte, une année manquante ou un autre problème ? Joignez un fichier ou rédigez une description — l’un ou l’autre suffit. Ajoutez le pays, l’année et la source pour accélérer la vérification.",
    tip1: "Joignez des preuves : captures d’écran, documents, tableurs ou données géographiques.",
    tip2: "Ajoutez le contexte : pays, année, niveau administratif et lien vers une source officielle.",
    tip3: "Écrivez une phrase : ce qui est faux, ce que cela devrait être et pourquoi.",
    filesLegend: "Fichiers justificatifs", optional: "facultatif",
    fileHint: "Envoyez uniquement des fichiers, uniquement du texte, ou les deux. Jusqu’à {files} fichiers, {size} chacun ({total} au total).",
    fileTypes: "Formats acceptés : {list}.",
    fileAdvice: "Pour un Shapefile, compressez d’abord .shp, .shx, .dbf et .prj dans un ZIP. Au-delà d’une limite, indiquez une URL de source et décrivez-la dans le texte.",
    dropTitle: "Glissez-déposez les fichiers ici", chooseFiles: "Choisir des fichiers",
    fileListLabel: "Fichiers sélectionnés", removeFile: "Retirer {name}",
    textLegend: "Description ou détail du signalement", textOptional: "facultatif si des fichiers sont joints",
    textRequired: "obligatoire sans fichier joint",
    textHint: "Décrivez ce qui est faux et ce que vous attendez. Précisez tout détail invisible dans les fichiers.",
    textPlaceholder: "État actuel : …\nCe que cela devrait être : …\nSource ou preuve : …", counter: "{n} / {max} caractères",
    detailsLegend: "Contexte", typeLabel: "Catégorie", typeHint: "Choisissez la catégorie la plus proche ; les corrections de données sont traitées en priorité.",
    typeData: "Correction de données", typeMissing: "Pays ou année manquant", typeBoundary: "Limite inexacte",
    typeAttribute: "Erreur d’attribut ou de code", typeFeature: "Suggestion de fonctionnalité", typeOther: "Autre",
    countryLabel: "Pays ou territoire", countryPlaceholder: "ISO3 ou nom, ex. BRA / Brésil",
    countryHint: "Recherchez par nom ou ISO3. Vous pouvez aussi saisir un nom absent de la liste.",
    countryMatch: "Reconnu : {name} ({iso3})", countryNoMatch: "Aucune correspondance ISO3 — le nom sera quand même envoyé.",
    levelLabel: "Niveau administratif", levelNone: "Non précisé", levelAdm0: "ADM0 · pays/territoire",
    levelAdm1: "ADM1 · province/État/région", levelAdm2: "ADM2 · municipalité/district",
    yearLabel: "Année", yearPlaceholder: "ex. 2025", sourceLabel: "URL de la source", sourcePlaceholder: "https://official-statistics.example/…",
    sourceHint: "Page d’un institut officiel de statistique, d’un journal officiel ou d’un jeu de données de référence.",
    contactLabel: "E-mail de suivi", contactPlaceholder: "you@example.org",
    contactHint: "Facultatif. Utilisé uniquement pour vous contacter au sujet de ce signalement ; jamais publié.",
    consentLabel: "Je ne concède que ma contribution originale : si elle est acceptée et publiée, elle est sous CC BY 4.0. Le contenu tiers n’est pas reconcessionné et conserve ses conditions amont ; je le partage pour vérification uniquement lorsque cela est permis. Accusés, e-mail et fichiers joints ne deviennent pas publics du seul fait de l’envoi.",
    submit: "Envoyer le signalement", submitting: "Envoi…", uploading: "Envoi du fichier {current} sur {total} · {percent} %", reset: "Effacer le formulaire",
    draftHint: "Le brouillon conserve uniquement votre description et vos options dans ce navigateur. Les URL, coordonnées et fichiers ne sont pas enregistrés ; saisissez-les à nouveau après rechargement.",
    draftRestored: "Brouillon restauré : description et options uniquement. Les URL, coordonnées et fichiers ne sont pas enregistrés.",
    contextNote: "Chargé depuis le lien : {summary}", resetConfirm: "Effacer tous les champs et les fichiers joints ?", retry: "Réessayer", signIn: "Se connecter",
    authChecking: "Vérification de la connexion…", authSignedIn: "Connecté en tant que {username}.", authSignedInUnknown: "Connecté à votre compte.", authGuestTitle: "La connexion est facultative",
    authGuestDesc: "Aucun compte n’est nécessaire. Connectez-vous seulement pour associer ce signalement à votre nom d’utilisateur.",
    authUnavailableTitle: "Envois temporairement indisponibles", authUnavailableDesc: "Vous pouvez encore rédiger un brouillon. Veuillez réessayer sous peu.",
    authCheckErrorDesc: "Impossible de vérifier la connexion. Vous pouvez quand même essayer d’envoyer ; la connexion est facultative.",
    errSummary: "Veuillez corriger ce qui suit avant l’envoi", errNeedContent: "Joignez au moins un fichier ou rédigez une description.",
    errSourceOnly: "Un lien de source seul ne suffit pas. Ajoutez une courte description ou joignez un fichier.",
    errTextLong: "Description trop longue ({n} / {max} caractères).", errSource: "Saisissez une URL de source http(s) valide.",
    errYear: "Saisissez une année entière entre 1900 et 2100.", errEmail: "Saisissez une adresse e-mail valide.",
    errConsent: "Veuillez confirmer que vous pouvez partager cet envoi selon ces conditions.",
    errFileTooLarge: "« {name} » pèse {size} ; la limite est de {max} par fichier.", errFileEmpty: "« {name} » est vide.",
    errFileType: "« {name} » n’est pas un type de fichier accepté.", errTooManyFiles: "Vous pouvez joindre au maximum {max} fichiers.",
    errTotalSize: "Les fichiers joints totalisent {size} ; la limite est de {max}.", errFileDuplicate: "« {name} » est déjà joint.",
    errServerField: "Veuillez vérifier ce champ.",
    resSuccessTitle: "Signalement reçu", resSuccessBody: "Merci. Conservez l’identifiant d’accusé ; enregistrez l’accusé privé pour y accéder plus tard.",
    resReceiptId: "Identifiant d’accusé", resReceivedAt: "Reçu le", resCategory: "Catégorie", resContextLabel: "Contexte",
    resFiles: "Fichiers", resNoFiles: "Texte uniquement",
    resPrivateNote: "Le fichier d’accusé privé contient le jeton d’accès que vous avez généré. Gardez-le privé ; cette page ne le conserve pas de façon permanente.",
    resCopyReceipt: "Copier l’accusé", resSaveReceipt: "Enregistrer l’accusé privé", resSubmitAnother: "Envoyer un autre",
    resRetry: "Réessayer l’envoi", resLogin: "Se connecter dans un nouvel onglet",
    resReadyAfterLogin: "Connecté en tant que {username}. Votre texte et vos fichiers sont toujours là — cliquez de nouveau sur Envoyer le signalement.",
    resErrorTitle: "Échec de l’envoi — votre saisie est conservée", resLoginTitle: "Connexion requise",
    resLoginBody: "Votre session est absente ou expirée. Votre texte et vos fichiers sélectionnés sont toujours sur cette page. Connectez-vous dans un nouvel onglet, revenez ici et renvoyez.",
    resRateBody: "Trop d’envois. Attendez {seconds} secondes puis réessayez. Votre saisie est toujours là.",
    resTooLargeBody: "L’envoi dépasse la limite de taille ({max}). Retirez ou réduisez des fichiers puis réessayez. Votre saisie est toujours là.",
    resTooManyBody: "Joignez au maximum {max} fichiers puis réessayez. Votre saisie est toujours là.",
    resTypeBody: "Un ou plusieurs fichiers ont un type ou un contenu non accepté. Retirez-les puis réessayez. Votre saisie est toujours là.",
    resAttachmentBody: "L’envoi des fichiers n’a pas pu aboutir. Votre texte et vos fichiers sont toujours là ; cliquez sur Réessayer l’envoi pour reprendre.",
    resForbiddenBody: "Ce compte ou ce service ne peut pas envoyer de signalement pour le moment. Votre saisie est toujours là.",
    resUnavailableBody: "Le service d’envoi est temporairement indisponible. Votre saisie est toujours là ; réessayez sous peu.",
    resNetworkBody: "Vérifiez votre connexion puis réessayez. Votre saisie est toujours là.",
    resInvalidBody: "Le serveur a refusé une partie de l’envoi. Vérifiez les champs ci-dessous puis réessayez. Votre saisie est toujours là.",
    resGenericBody: "Un problème est survenu. Votre saisie est toujours là ; veuillez réessayer.",
    historySummary: "Mes envois récents", historyNote: "Les accusés sont enregistrés uniquement dans ce navigateur et ne contiennent aucun jeton d’accès. Exportez-les si vous souhaitez une copie.",
    historyExport: "Exporter les accusés", historyClear: "Effacer l’historique", historyEmpty: "Aucun envoi pour l’instant.",
    historyClearConfirm: "Effacer tous les accusés enregistrés dans ce navigateur ?", toastCopied: "Accusé copié.",
    toastCopyFailed: "Copie automatique impossible. Sélectionnez le texte de l’accusé et copiez-le.",
    toastHistoryCleared: "Historique effacé.", toastFormCleared: "Formulaire effacé.",
    noScript: "Cette page a besoin de JavaScript pour téléverser des fichiers et envoyer un signalement."
  };
  I18N.ko = {
    title: "피드백 및 데이터 제보 · GTAmap",
    metaDesc: "GTAmap에 데이터 정정, 누락 연도 신고, 증거 파일을 제출하세요. 파일만 또는 텍스트만으로 제출할 수 있으며, 국가·연도·출처를 함께 보내면 접수증이 발급됩니다.",
    skip: "피드백 양식으로 이동", heroTitle: "피드백 및 데이터 제보",
    heroLead: "잘못된 경계, 누락된 연도 또는 다른 데이터 문제를 발견하셨나요? 파일을 첨부하거나 설명을 작성하세요. 둘 중 하나만으로도 충분합니다. 국가·연도·출처를 함께 적으면 확인이 빨라집니다.",
    tip1: "증거 첨부: 스크린샷, 문서, 스프레드시트, 지리 데이터.",
    tip2: "맥락 추가: 국가, 연도, 행정 수준, 공식 출처 링크.",
    tip3: "한 문장으로 작성: 무엇이 잘못되었고, 어떻게 되어야 하며, 근거는 무엇인지.",
    filesLegend: "증거 파일", optional: "선택",
    fileHint: "파일만, 텍스트만, 또는 둘 다 제출할 수 있습니다. 최대 {files}개, 파일당 {size}, 합계 {total}까지.",
    fileTypes: "지원 형식: {list}.",
    fileAdvice: "Shapefile은 .shp, .shx, .dbf, .prj를 먼저 ZIP으로 묶어 주세요. 용량을 초과하면 출처 URL을 적고 텍스트로 설명해 주세요.",
    dropTitle: "여기로 파일을 끌어다 놓으세요", chooseFiles: "파일 선택", fileListLabel: "선택한 파일", removeFile: "{name} 제거",
    textLegend: "설명 또는 제보 내용", textOptional: "파일 첨부 시 선택", textRequired: "파일이 없을 때 필수",
    textHint: "무엇이 잘못되었고 어떻게 되어야 하는지 적어 주세요. 파일에서 보이지 않는 세부 내용도 포함해 주세요.",
    textPlaceholder: "현재 상태: …\n되어야 할 모습: …\n출처 또는 증거: …", counter: "{n} / {max}자",
    detailsLegend: "맥락 정보", typeLabel: "분류", typeHint: "가장 가까운 항목을 선택하세요. 데이터 정정을 우선 검토합니다.",
    typeData: "데이터 정정", typeMissing: "국가 또는 연도 누락", typeBoundary: "경계 부정확",
    typeAttribute: "속성 또는 코드 오류", typeFeature: "기능 제안", typeOther: "기타",
    countryLabel: "국가 또는 지역", countryPlaceholder: "ISO3 또는 이름, 예: BRA / 브라질",
    countryHint: "이름이나 ISO3로 검색하세요. 목록에 없는 이름도 입력할 수 있습니다.",
    countryMatch: "인식됨: {name} ({iso3})", countryNoMatch: "ISO3가 일치하지 않지만 이름은 전송됩니다.",
    levelLabel: "행정 수준", levelNone: "지정 안 함", levelAdm0: "ADM0 · 국가/지역",
    levelAdm1: "ADM1 · 주/도/지역", levelAdm2: "ADM2 · 시/군/구",
    yearLabel: "연도", yearPlaceholder: "예: 2025", sourceLabel: "출처 URL", sourcePlaceholder: "https://official-statistics.example/…",
    sourceHint: "정부 통계기관, 공식 관보 또는 권위 있는 데이터셋 페이지.",
    contactLabel: "후속 연락 이메일", contactPlaceholder: "you@example.org",
    contactHint: "선택 사항. 이 제보에 대해 문의할 때만 사용하며 공개하지 않습니다.",
    consentLabel: "제 원문 기여분만 라이선스합니다. 채택·공개되면 CC BY 4.0으로 제공됩니다. 제3자 콘텐츠는 재라이선스하지 않으며 상위 조건이 적용됩니다. 허용된 범위에서만 검증 목적으로 공유합니다. 접수증, 이메일, 첨부 파일은 제출만으로 공개되지 않습니다.",
    submit: "제보 제출", submitting: "제출 중…", uploading: "파일 {current}/{total} 업로드 중 · {percent}%", reset: "양식 지우기",
    draftHint: "임시 저장은 이 브라우저에 설명과 선택 항목만 저장합니다. URL, 연락처, 파일은 저장되지 않으므로 새로고침 후 다시 입력하세요.",
    draftRestored: "설명과 선택 항목만 복원되었습니다. URL, 연락처, 파일은 저장되지 않습니다.",
    contextNote: "링크에서 불러온 정보: {summary}", resetConfirm: "모든 항목과 첨부 파일을 지우시겠습니까?", retry: "다시 시도", signIn: "로그인",
    authChecking: "로그인 상태 확인 중…", authSignedIn: "{username}(으)로 로그인됨.", authSignedInUnknown: "계정에 로그인되어 있습니다.", authGuestTitle: "로그인은 선택 사항입니다",
    authGuestDesc: "계정 없이도 제출할 수 있습니다. 로그인하면 제보가 사용자 이름에 연결됩니다.",
    authUnavailableTitle: "일시적으로 제출할 수 없습니다", authUnavailableDesc: "임시 저장은 계속 작성할 수 있습니다. 잠시 후 다시 시도해 주세요.",
    authCheckErrorDesc: "로그인 상태를 확인하지 못했습니다. 제출은 시도할 수 있으며 로그인은 선택 사항입니다.",
    errSummary: "제출 전에 다음 항목을 수정해 주세요", errNeedContent: "파일을 하나 이상 첨부하거나 설명을 작성해 주세요.",
    errSourceOnly: "출처 링크만으로는 제출할 수 없습니다. 짧은 설명을 쓰거나 파일을 첨부해 주세요.",
    errTextLong: "설명이 너무 깁니다({n} / {max}자).", errSource: "유효한 http(s) 출처 URL을 입력해 주세요.",
    errYear: "1900~2100 사이의 정수 연도를 입력해 주세요.", errEmail: "유효한 이메일 주소를 입력해 주세요.",
    errConsent: "위 조건에 따라 이 제출물을 공유할 수 있음을 확인해 주세요.",
    errFileTooLarge: "\"{name}\" 파일은 {size}이며 파일당 상한은 {max}입니다.", errFileEmpty: "\"{name}\" 파일이 비어 있습니다.",
    errFileType: "\"{name}\" 파일 형식은 허용되지 않습니다.", errTooManyFiles: "최대 {max}개 파일만 첨부할 수 있습니다.",
    errTotalSize: "첨부 파일 합계가 {size}이며 상한은 {max}입니다.", errFileDuplicate: "\"{name}\" 파일이 이미 첨부되어 있습니다.",
    errServerField: "이 항목을 확인해 주세요.",
    resSuccessTitle: "제보가 접수되었습니다", resSuccessBody: "감사합니다. 접수 번호를 보관하고, 나중에 확인하려면 비공개 접수증을 저장하세요.",
    resReceiptId: "접수 번호", resReceivedAt: "접수 시각", resCategory: "분류", resContextLabel: "맥락",
    resFiles: "파일", resNoFiles: "텍스트만",
    resPrivateNote: "비공개 접수증 파일에는 직접 생성한 접근 토큰이 들어 있습니다. 다른 사람에게 보여 주지 말고 보관하세요. 이 페이지는 토큰을 영구 저장하지 않습니다.",
    resCopyReceipt: "접수증 복사", resSaveReceipt: "비공개 접수증 저장", resSubmitAnother: "다른 제보 제출",
    resRetry: "제출 다시 시도", resLogin: "새 탭에서 로그인",
    resReadyAfterLogin: "{username}(으)로 로그인되었습니다. 텍스트와 파일이 그대로 남아 있으니 '제보 제출'을 다시 눌러 주세요.",
    resErrorTitle: "제출하지 못했습니다 — 입력 내용은 그대로 남아 있습니다", resLoginTitle: "로그인이 필요합니다",
    resLoginBody: "세션이 없거나 만료되었습니다. 입력한 텍스트와 선택한 파일은 이 페이지에 남아 있습니다. 새 탭에서 로그인한 뒤 돌아와 다시 제출해 주세요.",
    resRateBody: "제출이 너무 많습니다. {seconds}초 후 다시 시도해 주세요. 입력 내용은 그대로 남아 있습니다.",
    resTooLargeBody: "업로드가 크기 제한({max})을 초과했습니다. 파일을 줄이거나 제거한 뒤 다시 시도해 주세요. 입력 내용은 그대로 남아 있습니다.",
    resTooManyBody: "최대 {max}개 파일만 첨부할 수 있습니다. 조정 후 다시 시도해 주세요. 입력 내용은 그대로 남아 있습니다.",
    resTypeBody: "허용되지 않는 형식이나 내용의 파일이 있습니다. 제거한 뒤 다시 시도해 주세요. 입력 내용은 그대로 남아 있습니다.",
    resAttachmentBody: "파일 업로드를 마치지 못했습니다. 입력한 텍스트와 선택한 파일은 그대로 남아 있으니 '제출 다시 시도'를 눌러 계속하세요.",
    resForbiddenBody: "현재 이 계정 또는 서비스로는 제보를 제출할 수 없습니다. 입력 내용은 그대로 남아 있습니다.",
    resUnavailableBody: "제출 서비스를 일시적으로 사용할 수 없습니다. 입력 내용은 그대로 남아 있으니 잠시 후 다시 시도해 주세요.",
    resNetworkBody: "연결을 확인한 뒤 다시 시도해 주세요. 입력 내용은 그대로 남아 있습니다.",
    resInvalidBody: "서버가 제출 내용의 일부를 거부했습니다. 아래 항목을 확인한 뒤 다시 시도해 주세요. 입력 내용은 그대로 남아 있습니다.",
    resGenericBody: "문제가 발생했습니다. 입력 내용은 그대로 남아 있으니 다시 시도해 주세요.",
    historySummary: "최근 제출 내역", historyNote: "접수 기록은 이 브라우저에만 저장되며 접근 토큰은 포함하지 않습니다. 필요하면 내보내세요.",
    historyExport: "접수 기록 내보내기", historyClear: "기록 지우기", historyEmpty: "아직 제출 내역이 없습니다.",
    historyClearConfirm: "이 브라우저에 저장된 모든 접수 기록을 지우시겠습니까?", toastCopied: "접수증을 복사했습니다.",
    toastCopyFailed: "자동 복사에 실패했습니다. 접수증 텍스트를 선택해 직접 복사해 주세요.",
    toastHistoryCleared: "기록을 지웠습니다.", toastFormCleared: "양식을 지웠습니다.",
    noScript: "파일 업로드와 제보 제출에는 JavaScript가 필요합니다."
  };
  I18N.pt = {
    title: "Comentários e pistas de dados · GTAmap",
    metaDesc: "Envie ao GTAmap correções de dados, relatos de anos ausentes e arquivos de evidência. Anexe arquivos ou escreva uma descrição, informe país, ano e fonte e receba um recibo.",
    skip: "Ir para o formulário de comentários", heroTitle: "Comentários e pistas de dados",
    heroLead: "Encontrou um limite incorreto, um ano ausente ou outro problema nos dados? Anexe um arquivo ou escreva uma descrição — qualquer um dos dois basta. Informe país, ano e fonte para acelerar a verificação.",
    tip1: "Anexe evidências: capturas de tela, documentos, planilhas ou dados geográficos.",
    tip2: "Adicione contexto: país, ano, nível administrativo e link de uma fonte oficial.",
    tip3: "Escreva uma frase: o que está errado, como deveria ser e por quê.",
    filesLegend: "Arquivos de evidência", optional: "opcional",
    fileHint: "Envie somente arquivos, somente texto ou ambos. Até {files} arquivos, {size} cada ({total} no total).",
    fileTypes: "Formatos aceitos: {list}.",
    fileAdvice: "Para Shapefile, compacte primeiro .shp, .shx, .dbf e .prj em um ZIP. Acima de um limite? Informe uma URL de fonte e descreva-a no texto.",
    dropTitle: "Arraste e solte arquivos aqui", chooseFiles: "Escolher arquivos",
    fileListLabel: "Arquivos selecionados", removeFile: "Remover {name}",
    textLegend: "Descrição ou detalhes da pista", textOptional: "opcional quando há arquivos anexados",
    textRequired: "obrigatório quando não há arquivos",
    textHint: "Descreva o que está errado e o que se espera. Inclua detalhes que não apareçam nos arquivos.",
    textPlaceholder: "Estado atual: …\nComo deveria ser: …\nFonte ou evidência: …", counter: "{n} / {max} caracteres",
    detailsLegend: "Contexto", typeLabel: "Categoria", typeHint: "Escolha a categoria mais próxima; correções de dados são analisadas primeiro.",
    typeData: "Correção de dados", typeMissing: "País ou ano ausente", typeBoundary: "Limite impreciso",
    typeAttribute: "Erro de atributo ou código", typeFeature: "Sugestão de recurso", typeOther: "Outro",
    countryLabel: "País ou território", countryPlaceholder: "ISO3 ou nome, ex. BRA / Brasil",
    countryHint: "Pesquise por nome ou ISO3. Também é possível digitar um nome não listado.",
    countryMatch: "Reconhecido: {name} ({iso3})", countryNoMatch: "Sem correspondência ISO3 — o nome ainda será enviado.",
    levelLabel: "Nível administrativo", levelNone: "Não especificado", levelAdm0: "ADM0 · país/território",
    levelAdm1: "ADM1 · província/estado/região", levelAdm2: "ADM2 · município/distrito",
    yearLabel: "Ano", yearPlaceholder: "ex. 2025", sourceLabel: "URL da fonte", sourcePlaceholder: "https://official-statistics.example/…",
    sourceHint: "Página de um instituto oficial de estatística, diário oficial ou conjunto de dados autoritativo.",
    contactLabel: "E-mail para contato", contactPlaceholder: "you@example.org",
    contactHint: "Opcional. Usado apenas para perguntar sobre esta pista; nunca publicado.",
    consentLabel: "Licencio apenas minha contribuição original: se aceita e publicada, fica sob CC BY 4.0. Conteúdo de terceiros não é relicenciado e mantém seus termos de origem; compartilho-o para verificação somente quando permitido. Recibos, e-mail e anexos não se tornam públicos apenas pelo envio.",
    submit: "Enviar pista", submitting: "Enviando…", uploading: "Enviando arquivo {current} de {total} · {percent}%", reset: "Limpar formulário",
    draftHint: "O rascunho salva apenas a descrição e as opções selecionadas neste navegador. URLs, contatos e arquivos não são salvos; informe-os novamente após recarregar.",
    draftRestored: "Rascunho restaurado: apenas descrição e opções. URLs, contatos e arquivos não são salvos.",
    contextNote: "Carregado do link: {summary}", resetConfirm: "Limpar todos os campos e arquivos anexados?", retry: "Tentar novamente", signIn: "Entrar",
    authChecking: "Verificando o login…", authSignedIn: "Conectado como {username}.", authSignedInUnknown: "Conectado à sua conta.", authGuestTitle: "Entrar é opcional",
    authGuestDesc: "Não é necessário ter conta. Entre apenas se quiser vincular esta pista ao seu nome de usuário.",
    authUnavailableTitle: "Envios temporariamente indisponíveis", authUnavailableDesc: "Você ainda pode escrever um rascunho. Tente novamente em breve.",
    authCheckErrorDesc: "Não foi possível verificar o login. Você ainda pode tentar enviar; entrar é opcional.",
    errSummary: "Corrija o seguinte antes de enviar", errNeedContent: "Anexe pelo menos um arquivo ou escreva uma descrição.",
    errSourceOnly: "Apenas um link de fonte não basta. Adicione uma breve descrição ou anexe um arquivo.",
    errTextLong: "Descrição muito longa ({n} / {max} caracteres).", errSource: "Informe uma URL de fonte http(s) válida.",
    errYear: "Informe um ano inteiro entre 1900 e 2100.", errEmail: "Informe um endereço de e-mail válido.",
    errConsent: "Confirme que pode compartilhar este envio nestes termos.",
    errFileTooLarge: "\"{name}\" tem {size}; o limite é {max} por arquivo.", errFileEmpty: "\"{name}\" está vazio.",
    errFileType: "\"{name}\" não é um tipo de arquivo aceito.", errTooManyFiles: "Você pode anexar no máximo {max} arquivos.",
    errTotalSize: "Os arquivos anexados somam {size}; o limite é {max}.", errFileDuplicate: "\"{name}\" já está anexado.",
    errServerField: "Verifique este campo.",
    resSuccessTitle: "Pista recebida", resSuccessBody: "Obrigado. Guarde o ID do recibo; salve o recibo privado para acessá-lo mais tarde.",
    resReceiptId: "ID do recibo", resReceivedAt: "Recebido em", resCategory: "Categoria", resContextLabel: "Contexto",
    resFiles: "Arquivos", resNoFiles: "Somente texto",
    resPrivateNote: "O arquivo de recibo privado contém o token de acesso que você gerou. Mantenha-o privado; esta página não o armazena permanentemente.",
    resCopyReceipt: "Copiar recibo", resSaveReceipt: "Salvar recibo privado", resSubmitAnother: "Enviar outro",
    resRetry: "Tentar envio novamente", resLogin: "Entrar em nova aba",
    resReadyAfterLogin: "Conectado como {username}. Seu texto e seus arquivos continuam aqui — clique em Enviar pista novamente.",
    resErrorTitle: "Falha no envio — sua entrada continua aqui", resLoginTitle: "Login necessário",
    resLoginBody: "Sua sessão está ausente ou expirada. Seu texto e arquivos selecionados continuam nesta página. Entre em uma nova aba, volte aqui e envie novamente.",
    resRateBody: "Muitos envios. Aguarde {seconds} segundos e tente novamente. Sua entrada continua aqui.",
    resTooLargeBody: "O envio excede o limite de tamanho ({max}). Remova ou reduza arquivos e tente novamente. Sua entrada continua aqui.",
    resTooManyBody: "Anexe no máximo {max} arquivos e tente novamente. Sua entrada continua aqui.",
    resTypeBody: "Um ou mais arquivos têm tipo ou conteúdo não aceito. Remova-os e tente novamente. Sua entrada continua aqui.",
    resAttachmentBody: "O envio dos arquivos não foi concluído. Seu texto e arquivos continuam aqui; clique em Tentar envio novamente para retomar.",
    resForbiddenBody: "Esta conta ou serviço não pode enviar pistas no momento. Sua entrada continua aqui.",
    resUnavailableBody: "O serviço de envio está temporariamente indisponível. Sua entrada continua aqui; tente novamente em breve.",
    resNetworkBody: "Verifique sua conexão e tente novamente. Sua entrada continua aqui.",
    resInvalidBody: "O servidor rejeitou parte do envio. Verifique os campos abaixo e tente novamente. Sua entrada continua aqui.",
    resGenericBody: "Algo deu errado. Sua entrada continua aqui; tente novamente.",
    historySummary: "Meus envios recentes", historyNote: "Os recibos são armazenados apenas neste navegador e não contêm tokens de acesso. Exporte-os se precisar de uma cópia.",
    historyExport: "Exportar recibos", historyClear: "Limpar histórico", historyEmpty: "Nenhum envio ainda.",
    historyClearConfirm: "Limpar todos os recibos salvos neste navegador?", toastCopied: "Recibo copiado.",
    toastCopyFailed: "Não foi possível copiar automaticamente. Selecione o texto do recibo e copie.",
    toastHistoryCleared: "Histórico limpo.", toastFormCleared: "Formulário limpo.",
    noScript: "Esta página precisa de JavaScript para enviar arquivos e pistas."
  };
  I18N.de = {
    title: "Feedback und Datenhinweise · GTAmap",
    metaDesc: "Senden Sie GTAmap Datenkorrekturen, Meldungen zu fehlenden Jahren und Belegdateien. Dateien anhängen oder eine Beschreibung schreiben, Land, Jahr und Quelle ergänzen und eine Empfangsbestätigung erhalten.",
    skip: "Zum Feedback-Formular springen", heroTitle: "Feedback und Datenhinweise",
    heroLead: "Eine falsche Grenze, ein fehlendes Jahr oder ein anderes Datenproblem gefunden? Datei anhängen oder Beschreibung schreiben — eines von beiden reicht. Mit Land, Jahr und Quelle können wir es schneller prüfen.",
    tip1: "Belege anhängen: Screenshots, Dokumente, Tabellen oder Geodaten.",
    tip2: "Kontext ergänzen: Land, Jahr, Verwaltungsebene und Link zu einer amtlichen Quelle.",
    tip3: "In einem Satz beschreiben: Was ist falsch, was sollte es sein und warum.",
    filesLegend: "Belegdateien", optional: "optional",
    fileHint: "Nur Dateien, nur Text oder beides senden. Maximal {files} Dateien, je {size} ({total} insgesamt).",
    fileTypes: "Zulässige Formate: {list}.",
    fileAdvice: "Shapefiles bitte zuerst .shp, .shx, .dbf und .prj in eine ZIP packen. Über einer Grenze? Quell-URL angeben und im Text beschreiben.",
    dropTitle: "Dateien hierher ziehen und ablegen", chooseFiles: "Dateien auswählen",
    fileListLabel: "Ausgewählte Dateien", removeFile: "{name} entfernen",
    textLegend: "Beschreibung oder Hinweisdetails", textOptional: "optional bei angehängten Dateien", textRequired: "erforderlich ohne Dateien",
    textHint: "Beschreiben Sie, was falsch ist und was erwartet wird. Nennen Sie auch Details, die in den Dateien nicht sichtbar sind.",
    textPlaceholder: "Aktueller Zustand: …\nSollzustand: …\nQuelle oder Beleg: …", counter: "{n} / {max} Zeichen",
    detailsLegend: "Kontext", typeLabel: "Kategorie", typeHint: "Die passendste Kategorie wählen; Datenkorrekturen werden zuerst geprüft.",
    typeData: "Datenkorrektur", typeMissing: "Fehlendes Land oder Jahr", typeBoundary: "Ungenaue Grenze",
    typeAttribute: "Attribut- oder Codefehler", typeFeature: "Funktionsvorschlag", typeOther: "Sonstiges",
    countryLabel: "Land oder Gebiet", countryPlaceholder: "ISO3 oder Name, z. B. BRA / Brasilien",
    countryHint: "Nach Name oder ISO3 suchen. Ein nicht gelisteter Name kann ebenfalls eingegeben werden.",
    countryMatch: "Erkannt: {name} ({iso3})", countryNoMatch: "Keine ISO3-Übereinstimmung — der Name wird trotzdem gesendet.",
    levelLabel: "Verwaltungsebene", levelNone: "Nicht angegeben", levelAdm0: "ADM0 · Land/Gebiet",
    levelAdm1: "ADM1 · Provinz/Bundesland/Region", levelAdm2: "ADM2 · Gemeinde/Bezirk",
    yearLabel: "Jahr", yearPlaceholder: "z. B. 2025", sourceLabel: "Quell-URL", sourcePlaceholder: "https://official-statistics.example/…",
    sourceHint: "Seite eines amtlichen Statistikamts, eines Amtsblatts oder eines maßgeblichen Datensatzes.",
    contactLabel: "E-Mail für Rückfragen", contactPlaceholder: "you@example.org",
    contactHint: "Optional. Wird nur für Rückfragen zu diesem Hinweis verwendet und nie veröffentlicht.",
    consentLabel: "Ich lizenziere nur meinen eigenen Beitrag: Wird er angenommen und veröffentlicht, gilt CC BY 4.0. Inhalte Dritter werden nicht weiterlizenziert und behalten ihre Ursprungsbedingungen; ich teile sie zur Prüfung nur, soweit erlaubt. Belege, E-Mail und Anhänge werden nicht allein durch das Senden öffentlich.",
    submit: "Hinweis senden", submitting: "Wird gesendet…", uploading: "Datei {current} von {total} wird hochgeladen · {percent} %", reset: "Formular leeren",
    draftHint: "Der Entwurf speichert in diesem Browser nur Beschreibung und ausgewählte Optionen. URLs, Kontaktdaten und Dateien werden nicht gespeichert; nach dem Neuladen erneut eingeben.",
    draftRestored: "Entwurf wiederhergestellt: nur Beschreibung und Optionen. URLs, Kontaktdaten und Dateien werden nicht gespeichert.",
    contextNote: "Aus dem Link übernommen: {summary}", resetConfirm: "Alle Felder und angehängten Dateien leeren?", retry: "Erneut versuchen", signIn: "Anmelden",
    authChecking: "Anmeldestatus wird geprüft…", authSignedIn: "Angemeldet als {username}.", authSignedInUnknown: "Bei Ihrem Konto angemeldet.", authGuestTitle: "Anmeldung ist optional",
    authGuestDesc: "Ein Konto ist nicht erforderlich. Melden Sie sich nur an, wenn der Hinweis Ihrem Benutzernamen zugeordnet werden soll.",
    authUnavailableTitle: "Einsendungen derzeit nicht möglich", authUnavailableDesc: "Sie können weiterhin einen Entwurf schreiben. Bitte versuchen Sie es bald erneut.",
    authCheckErrorDesc: "Anmeldestatus konnte nicht geprüft werden. Sie können trotzdem versuchen zu senden; die Anmeldung ist optional.",
    errSummary: "Bitte vor dem Senden Folgendes korrigieren", errNeedContent: "Mindestens eine Datei anhängen oder eine Beschreibung schreiben.",
    errSourceOnly: "Ein Quell-Link allein reicht nicht. Kurze Beschreibung ergänzen oder eine Datei anhängen.",
    errTextLong: "Beschreibung zu lang ({n} / {max} Zeichen).", errSource: "Gültige http(s)-Quell-URL eingeben.",
    errYear: "Ganzes Jahr zwischen 1900 und 2100 eingeben.", errEmail: "Gültige E-Mail-Adresse eingeben.",
    errConsent: "Bitte bestätigen Sie, dass Sie diese Einsendung zu diesen Bedingungen teilen dürfen.",
    errFileTooLarge: "„{name}“ ist {size}; das Limit pro Datei ist {max}.", errFileEmpty: "„{name}“ ist leer.",
    errFileType: "„{name}“ ist kein zulässiger Dateityp.", errTooManyFiles: "Maximal {max} Dateien können angehängt werden.",
    errTotalSize: "Die angehängten Dateien umfassen {size}; das Limit ist {max}.", errFileDuplicate: "„{name}“ ist bereits angehängt.",
    errServerField: "Bitte dieses Feld prüfen.",
    resSuccessTitle: "Hinweis eingegangen", resSuccessBody: "Vielen Dank. Bewahren Sie die Beleg-ID auf; speichern Sie die private Bestätigung, um später darauf zuzugreifen.",
    resReceiptId: "Beleg-ID", resReceivedAt: "Eingegangen", resCategory: "Kategorie", resContextLabel: "Kontext",
    resFiles: "Dateien", resNoFiles: "Nur Text",
    resPrivateNote: "Die private Bestätigungsdatei enthält das von Ihnen erzeugte Zugriffstoken. Halten Sie sie geheim; diese Seite speichert das Token nicht dauerhaft.",
    resCopyReceipt: "Bestätigung kopieren", resSaveReceipt: "Private Bestätigung speichern", resSubmitAnother: "Weiteren senden",
    resRetry: "Einsendung erneut versuchen", resLogin: "In neuem Tab anmelden",
    resReadyAfterLogin: "Angemeldet als {username}. Text und Dateien sind noch vorhanden — erneut auf „Hinweis senden“ klicken.",
    resErrorTitle: "Einsendung fehlgeschlagen — Ihre Eingaben sind noch da", resLoginTitle: "Anmeldung erforderlich",
    resLoginBody: "Sitzung fehlt oder ist abgelaufen. Ihr Text und die ausgewählten Dateien sind noch auf dieser Seite. In einem neuen Tab anmelden, hierher zurückkehren und erneut senden.",
    resRateBody: "Zu viele Einsendungen. {seconds} Sekunden warten und erneut versuchen. Ihre Eingaben sind noch da.",
    resTooLargeBody: "Der Upload überschreitet die Größenbegrenzung ({max}). Dateien entfernen oder verkleinern und erneut versuchen. Ihre Eingaben sind noch da.",
    resTooManyBody: "Höchstens {max} Dateien anhängen und erneut versuchen. Ihre Eingaben sind noch da.",
    resTypeBody: "Mindestens eine Datei hat einen nicht zulässigen Typ oder Inhalt. Entfernen Sie sie und versuchen Sie es erneut. Ihre Eingaben sind noch da.",
    resAttachmentBody: "Der Datei-Upload konnte nicht abgeschlossen werden. Text und Dateien sind noch da; klicken Sie auf „Einsendung erneut versuchen“, um fortzufahren.",
    resForbiddenBody: "Dieses Konto oder dieser Dienst kann derzeit keine Hinweise senden. Ihre Eingaben sind noch da.",
    resUnavailableBody: "Der Einsendungsdienst ist vorübergehend nicht verfügbar. Ihre Eingaben sind noch da; bitte bald erneut versuchen.",
    resNetworkBody: "Verbindung prüfen und erneut versuchen. Ihre Eingaben sind noch da.",
    resInvalidBody: "Der Server hat einen Teil der Einsendung abgelehnt. Felder unten prüfen und erneut versuchen. Ihre Eingaben sind noch da.",
    resGenericBody: "Etwas ist schiefgelaufen. Ihre Eingaben sind noch da; bitte erneut versuchen.",
    historySummary: "Meine letzten Einsendungen", historyNote: "Belegdaten werden nur in diesem Browser gespeichert und enthalten keine Zugriffstoken. Bei Bedarf exportieren.",
    historyExport: "Belege exportieren", historyClear: "Verlauf löschen", historyEmpty: "Noch keine Einsendungen.",
    historyClearConfirm: "Alle in diesem Browser gespeicherten Belege löschen?", toastCopied: "Bestätigung kopiert.",
    toastCopyFailed: "Automatisches Kopieren fehlgeschlagen. Bestätigungstext markieren und kopieren.",
    toastHistoryCleared: "Verlauf gelöscht.", toastFormCleared: "Formular geleert.",
    noScript: "Diese Seite benötigt JavaScript, um Dateien hochzuladen und einen Hinweis zu senden."
  };
  I18N.hi = {
    title: "फ़ीडबैक और डेटा सुराग · GTAmap",
    metaDesc: "GTAmap को डेटा सुधार, गुम वर्ष की रिपोर्ट और प्रमाण फ़ाइलें भेजें। केवल फ़ाइलें या केवल लेख भेजें, देश, वर्ष और स्रोत जोड़ें और प्राप्ति रसीद पाएँ।",
    skip: "फ़ीडबैक फ़ॉर्म पर जाएँ", heroTitle: "फ़ीडबैक और डेटा सुराग",
    heroLead: "गलत सीमा, गुम वर्ष या कोई अन्य डेटा समस्या मिली? फ़ाइल संलग्न करें या विवरण लिखें — इनमें से कोई एक पर्याप्त है। जाँच तेज़ करने के लिए देश, वर्ष और स्रोत जोड़ें।",
    tip1: "प्रमाण संलग्न करें: स्क्रीनशॉट, दस्तावेज़, स्प्रेडशीट या भू-डेटा।",
    tip2: "संदर्भ जोड़ें: देश, वर्ष, प्रशासनिक स्तर और आधिकारिक स्रोत लिंक।",
    tip3: "एक वाक्य लिखें: क्या गलत है, क्या होना चाहिए और क्यों।",
    filesLegend: "प्रमाण फ़ाइलें", optional: "वैकल्पिक",
    fileHint: "केवल फ़ाइलें, केवल लेख या दोनों भेजें। अधिकतम {files} फ़ाइलें, हर एक {size} ({total} कुल)।",
    fileTypes: "स्वीकृत प्रारूप: {list}।",
    fileAdvice: "Shapefile के लिए पहले .shp, .shx, .dbf और .prj को ZIP में पैक करें। सीमा से अधिक होने पर स्रोत URL दें और लेख में समझाएँ।",
    dropTitle: "फ़ाइलें यहाँ खींचकर छोड़ें", chooseFiles: "फ़ाइलें चुनें", fileListLabel: "चुनी गई फ़ाइलें", removeFile: "{name} हटाएँ",
    textLegend: "विवरण या सुराग का ब्यौरा", textOptional: "फ़ाइल संलग्न होने पर वैकल्पिक", textRequired: "फ़ाइल न होने पर आवश्यक",
    textHint: "बताएँ कि क्या गलत है और क्या अपेक्षित है। फ़ाइलों में न दिखने वाला ब्यौरा भी लिखें।",
    textPlaceholder: "वर्तमान स्थिति: …\nक्या होना चाहिए: …\nस्रोत या प्रमाण: …", counter: "{n} / {max} अक्षर",
    detailsLegend: "संदर्भ", typeLabel: "श्रेणी", typeHint: "सबसे निकट विकल्प चुनें; डेटा सुधार पहले देखे जाते हैं।",
    typeData: "डेटा सुधार", typeMissing: "देश या वर्ष गुम", typeBoundary: "सीमा अशुद्ध",
    typeAttribute: "विशेषता या कोड त्रुटि", typeFeature: "सुविधा सुझाव", typeOther: "अन्य",
    countryLabel: "देश या क्षेत्र", countryPlaceholder: "ISO3 या नाम, जैसे BRA / Brazil",
    countryHint: "नाम या ISO3 से खोजें। सूची में न होने पर नाम स्वयं भी लिख सकते हैं।",
    countryMatch: "पहचाना गया: {name} ({iso3})", countryNoMatch: "ISO3 मेल नहीं खाता — नाम फिर भी भेजा जाएगा।",
    levelLabel: "प्रशासनिक स्तर", levelNone: "निर्दिष्ट नहीं", levelAdm0: "ADM0 · देश/क्षेत्र",
    levelAdm1: "ADM1 · प्रांत/राज्य/क्षेत्र", levelAdm2: "ADM2 · नगरपालिका/ज़िला",
    yearLabel: "वर्ष", yearPlaceholder: "जैसे 2025", sourceLabel: "स्रोत URL", sourcePlaceholder: "https://official-statistics.example/…",
    sourceHint: "सरकारी सांख्यिकी कार्यालय, आधिकारिक राजपत्र या प्रामाणिक डेटासेट का पृष्ठ।",
    contactLabel: "फ़ॉलो-अप ईमेल", contactPlaceholder: "you@example.org",
    contactHint: "वैकल्पिक। केवल इस सुराग के बारे में पूछने के लिए उपयोग होगा; कभी प्रकाशित नहीं होगा।",
    consentLabel: "मैं केवल अपने मूल योगदान को लाइसेंस देता/देती हूँ: स्वीकृत और प्रकाशित होने पर वह CC BY 4.0 के अंतर्गत होगा। तृतीय-पक्ष सामग्री को पुनः लाइसेंस नहीं दिया जाता और उसकी मूल शर्तें लागू रहती हैं; मैं उसे केवल अनुमति होने पर सत्यापन हेतु साझा करता/करती हूँ। रसीदें, ईमेल और संलग्न फ़ाइलें केवल भेजने से सार्वजनिक नहीं होतीं।",
    submit: "सुराग भेजें", submitting: "भेजा जा रहा है…", uploading: "{total} में से फ़ाइल {current} अपलोड हो रही है · {percent}%", reset: "फ़ॉर्म साफ़ करें",
    draftHint: "ड्राफ़्ट इस ब्राउज़र में केवल विवरण और चुने गए विकल्प सहेजता है। URL, संपर्क विवरण और फ़ाइलें नहीं सहेजी जातीं; पुनः लोड करने पर फिर से भरें।",
    draftRestored: "केवल विवरण और चुने गए विकल्प बहाल हुए। URL, संपर्क विवरण और फ़ाइलें नहीं सहेजी जातीं।",
    contextNote: "लिंक से लिया गया: {summary}", resetConfirm: "सभी फ़ील्ड और संलग्न फ़ाइलें साफ़ करें?", retry: "फिर कोशिश करें", signIn: "साइन इन",
    authChecking: "साइन-इन स्थिति जाँची जा रही है…", authSignedIn: "{username} के रूप में साइन इन।", authSignedInUnknown: "आपके खाते में साइन इन है।", authGuestTitle: "साइन इन वैकल्पिक है",
    authGuestDesc: "बिना खाते के भी भेज सकते हैं। साइन इन करें ताकि सुराग आपके उपयोगकर्ता नाम से जुड़े।",
    authUnavailableTitle: "अभी सबमिशन उपलब्ध नहीं", authUnavailableDesc: "आप ड्राफ़्ट लिख सकते हैं। थोड़ी देर बाद फिर कोशिश करें।",
    authCheckErrorDesc: "साइन-इन स्थिति जाँची नहीं जा सकी। आप फिर भी भेजने का प्रयास कर सकते हैं; साइन इन वैकल्पिक है।",
    errSummary: "भेजने से पहले इन्हें ठीक करें", errNeedContent: "कम से कम एक फ़ाइल संलग्न करें या विवरण लिखें।",
    errSourceOnly: "केवल स्रोत लिंक पर्याप्त नहीं है। छोटा विवरण जोड़ें या फ़ाइल संलग्न करें।",
    errTextLong: "विवरण बहुत लंबा है ({n} / {max} अक्षर)।", errSource: "मान्य http(s) स्रोत URL दर्ज करें।",
    errYear: "1900 से 2100 के बीच पूर्णांक वर्ष दर्ज करें।", errEmail: "मान्य ईमेल पता दर्ज करें।",
    errConsent: "पुष्टि करें कि आप इन शर्तों के अंतर्गत यह सबमिशन साझा कर सकते हैं।",
    errFileTooLarge: "\"{name}\" {size} है; प्रति फ़ाइल सीमा {max} है।", errFileEmpty: "\"{name}\" खाली है।",
    errFileType: "\"{name}\" स्वीकृत फ़ाइल प्रकार नहीं है।", errTooManyFiles: "अधिकतम {max} फ़ाइलें संलग्न कर सकते हैं।",
    errTotalSize: "संलग्न फ़ाइलों का कुल {size} है; सीमा {max} है।", errFileDuplicate: "\"{name}\" पहले से संलग्न है।",
    errServerField: "कृपया यह फ़ील्ड जाँचें।",
    resSuccessTitle: "सुराग प्राप्त हुआ", resSuccessBody: "धन्यवाद। रसीद आईडी संभालकर रखें; बाद में देखने के लिए निजी रसीद सहेजें।",
    resReceiptId: "रसीद आईडी", resReceivedAt: "प्राप्त समय", resCategory: "श्रेणी", resContextLabel: "संदर्भ",
    resFiles: "फ़ाइलें", resNoFiles: "केवल लेख",
    resPrivateNote: "निजी रसीद फ़ाइल में आपके द्वारा बनाया गया एक्सेस टोकन होता है। इसे निजी रखें; यह पृष्ठ उसे स्थायी रूप से संग्रहीत नहीं करता।",
    resCopyReceipt: "रसीद कॉपी करें", resSaveReceipt: "निजी रसीद सहेजें", resSubmitAnother: "दूसरा भेजें",
    resRetry: "फिर भेजें", resLogin: "नए टैब में साइन इन करें",
    resReadyAfterLogin: "{username} के रूप में साइन इन। आपका लेख और फ़ाइलें अभी भी मौजूद हैं — फिर से 'सुराग भेजें' पर क्लिक करें।",
    resErrorTitle: "भेजा नहीं जा सका — आपका इनपुट अभी भी यहाँ है", resLoginTitle: "साइन इन आवश्यक",
    resLoginBody: "सत्र अनुपस्थित या समाप्त है। आपका लेख और चुनी गई फ़ाइलें अभी भी इस पृष्ठ पर हैं। नए टैब में साइन इन करें, यहाँ लौटें और फिर भेजें।",
    resRateBody: "बहुत अधिक सबमिशन। {seconds} सेकंड रुककर फिर कोशिश करें। आपका इनपुट अभी भी यहाँ है।",
    resTooLargeBody: "अपलोड आकार सीमा ({max}) से अधिक है। फ़ाइलें हटाएँ या छोटी करें और फिर कोशिश करें। आपका इनपुट अभी भी यहाँ है।",
    resTooManyBody: "अधिकतम {max} फ़ाइलें संलग्न करें और फिर कोशिश करें। आपका इनपुट अभी भी यहाँ है।",
    resTypeBody: "एक या अधिक फ़ाइलों का प्रकार या सामग्री स्वीकृत नहीं है। उन्हें हटाकर फिर कोशिश करें। आपका इनपुट अभी भी यहाँ है।",
    resAttachmentBody: "फ़ाइल अपलोड पूरा नहीं हो सका। आपका लेख और फ़ाइलें अभी भी यहाँ हैं; जारी रखने के लिए 'फिर भेजें' पर क्लिक करें।",
    resForbiddenBody: "यह खाता या सेवा अभी सुराग नहीं भेज सकती। आपका इनपुट अभी भी यहाँ है।",
    resUnavailableBody: "सबमिशन सेवा अस्थायी रूप से अनुपलब्ध है। आपका इनपुट अभी भी यहाँ है; थोड़ी देर बाद फिर कोशिश करें।",
    resNetworkBody: "कनेक्शन जाँचें और फिर कोशिश करें। आपका इनपुट अभी भी यहाँ है।",
    resInvalidBody: "सर्वर ने सबमिशन का कुछ भाग अस्वीकार किया। नीचे दिए फ़ील्ड जाँचें और फिर कोशिश करें। आपका इनपुट अभी भी यहाँ है।",
    resGenericBody: "कुछ गलत हुआ। आपका इनपुट अभी भी यहाँ है; कृपया फिर कोशिश करें।",
    historySummary: "मेरे हाल के सबमिशन", historyNote: "रसीद रिकॉर्ड केवल इस ब्राउज़र में रहते हैं और उनमें एक्सेस टोकन नहीं होते। प्रति चाहिए तो निर्यात करें।",
    historyExport: "रसीदें निर्यात करें", historyClear: "इतिहास साफ़ करें", historyEmpty: "अभी कोई सबमिशन नहीं।",
    historyClearConfirm: "इस ब्राउज़र में सहेजी सभी रसीदें साफ़ करें?", toastCopied: "रसीद कॉपी हुई।",
    toastCopyFailed: "स्वतः कॉपी नहीं हो सकी। रसीद का लेख चुनकर कॉपी करें।",
    toastHistoryCleared: "इतिहास साफ़ हुआ।", toastFormCleared: "फ़ॉर्म साफ़ हुआ।",
    noScript: "फ़ाइलें अपलोड करने और सुराग भेजने के लिए इस पृष्ठ को JavaScript चाहिए।"
  };
  I18N.es = {
    title: "Comentarios y pistas de datos · GTAmap",
    metaDesc: "Envíe a GTAmap correcciones de datos, informes de años faltantes y archivos de evidencia. Adjunte archivos o escriba una descripción, añada país, año y fuente, y reciba un justificante.",
    skip: "Ir al formulario de comentarios", heroTitle: "Comentarios y pistas de datos",
    heroLead: "¿Encontró un límite incorrecto, un año faltante u otro problema de datos? Adjunte un archivo o escriba una descripción: basta con cualquiera de los dos. Añada país, año y fuente para ayudarnos a verificarlo antes.",
    tip1: "Adjunte evidencia: capturas de pantalla, documentos, hojas de cálculo o datos geográficos.",
    tip2: "Añada contexto: país, año, nivel administrativo y enlace a una fuente oficial.",
    tip3: "Escriba una frase: qué está mal, cómo debería ser y por qué.",
    filesLegend: "Archivos de evidencia", optional: "opcional",
    fileHint: "Envíe solo archivos, solo texto o ambos. Hasta {files} archivos, {size} cada uno ({total} en total).",
    fileTypes: "Formatos aceptados: {list}.",
    fileAdvice: "Para Shapefile, comprima primero .shp, .shx, .dbf y .prj en un ZIP. ¿Supera un límite? Indique una URL de fuente y descríbala en el texto.",
    dropTitle: "Arrastre y suelte los archivos aquí", chooseFiles: "Elegir archivos",
    fileListLabel: "Archivos seleccionados", removeFile: "Quitar {name}",
    textLegend: "Descripción o detalles de la pista", textOptional: "opcional si se adjuntan archivos", textRequired: "obligatorio si no hay archivos",
    textHint: "Describa qué está mal y qué espera. Incluya cualquier detalle que no se vea en los archivos.",
    textPlaceholder: "Estado actual: …\nCómo debería ser: …\nFuente o evidencia: …", counter: "{n} / {max} caracteres",
    detailsLegend: "Contexto", typeLabel: "Categoría", typeHint: "Elija la categoría más cercana; las correcciones de datos se revisan primero.",
    typeData: "Corrección de datos", typeMissing: "País o año faltante", typeBoundary: "Límite inexacto",
    typeAttribute: "Error de atributo o código", typeFeature: "Sugerencia de función", typeOther: "Otro",
    countryLabel: "País o territorio", countryPlaceholder: "ISO3 o nombre, p. ej. BRA / Brasil",
    countryHint: "Busque por nombre o ISO3. También puede escribir un nombre que no aparezca en la lista.",
    countryMatch: "Reconocido: {name} ({iso3})", countryNoMatch: "Sin coincidencia ISO3; el nombre se enviará igualmente.",
    levelLabel: "Nivel administrativo", levelNone: "No especificado", levelAdm0: "ADM0 · país/territorio",
    levelAdm1: "ADM1 · provincia/estado/región", levelAdm2: "ADM2 · municipio/distrito",
    yearLabel: "Año", yearPlaceholder: "p. ej. 2025", sourceLabel: "URL de la fuente", sourcePlaceholder: "https://official-statistics.example/…",
    sourceHint: "Página de un instituto oficial de estadística, boletín oficial o conjunto de datos autorizado.",
    contactLabel: "Correo de contacto", contactPlaceholder: "you@example.org",
    contactHint: "Opcional. Se usa solo para consultarle sobre esta pista; nunca se publica.",
    consentLabel: "Solo licencio mi contribución original: si se acepta y publica, queda bajo CC BY 4.0. El contenido de terceros no se relicencia y conserva sus términos de origen; lo comparto para verificación solo cuando está permitido. Los justificantes, el correo y los archivos adjuntos no se hacen públicos solo por enviarlos.",
    submit: "Enviar pista", submitting: "Enviando…", uploading: "Subiendo archivo {current} de {total} · {percent}%", reset: "Limpiar formulario",
    draftHint: "El borrador solo guarda en este navegador la descripción y las opciones seleccionadas. Las URL, los datos de contacto y los archivos no se guardan; vuelva a introducirlos al recargar.",
    draftRestored: "Borrador restaurado: solo descripción y opciones. Las URL, los datos de contacto y los archivos no se guardan.",
    contextNote: "Cargado desde el enlace: {summary}", resetConfirm: "¿Limpiar todos los campos y archivos adjuntos?", retry: "Reintentar", signIn: "Iniciar sesión",
    authChecking: "Comprobando el inicio de sesión…", authSignedIn: "Sesión iniciada como {username}.", authSignedInUnknown: "Sesión iniciada en su cuenta.", authGuestTitle: "Iniciar sesión es opcional",
    authGuestDesc: "No se necesita cuenta. Inicie sesión solo si desea vincular esta pista a su nombre de usuario.",
    authUnavailableTitle: "Envíos temporalmente no disponibles", authUnavailableDesc: "Aún puede escribir un borrador. Vuelva a intentarlo en breve.",
    authCheckErrorDesc: "No se pudo comprobar el inicio de sesión. Puede intentar enviar igualmente; iniciar sesión es opcional.",
    errSummary: "Corrija lo siguiente antes de enviar", errNeedContent: "Adjunte al menos un archivo o escriba una descripción.",
    errSourceOnly: "Un enlace de fuente por sí solo no basta. Añada una breve descripción o adjunte un archivo.",
    errTextLong: "La descripción es demasiado larga ({n} / {max} caracteres).", errSource: "Introduzca una URL de fuente http(s) válida.",
    errYear: "Introduzca un año entero entre 1900 y 2100.", errEmail: "Introduzca una dirección de correo válida.",
    errConsent: "Confirme que puede compartir este envío en estos términos.",
    errFileTooLarge: "\"{name}\" pesa {size}; el límite es {max} por archivo.", errFileEmpty: "\"{name}\" está vacío.",
    errFileType: "\"{name}\" no es un tipo de archivo aceptado.", errTooManyFiles: "Puede adjuntar como máximo {max} archivos.",
    errTotalSize: "Los archivos adjuntos suman {size}; el límite es {max}.", errFileDuplicate: "\"{name}\" ya está adjunto.",
    errServerField: "Revise este campo.",
    resSuccessTitle: "Pista recibida", resSuccessBody: "Gracias. Guarde el ID del justificante; guarde el justificante privado para poder acceder a él más tarde.",
    resReceiptId: "ID del justificante", resReceivedAt: "Recibido", resCategory: "Categoría", resContextLabel: "Contexto",
    resFiles: "Archivos", resNoFiles: "Solo texto",
    resPrivateNote: "El archivo de justificante privado contiene el token de acceso que generó. Manténgalo en privado; esta página no lo almacena de forma permanente.",
    resCopyReceipt: "Copiar justificante", resSaveReceipt: "Guardar justificante privado", resSubmitAnother: "Enviar otra",
    resRetry: "Reintentar envío", resLogin: "Iniciar sesión en una pestaña nueva",
    resReadyAfterLogin: "Sesión iniciada como {username}. Su texto y archivos siguen aquí; vuelva a pulsar Enviar pista.",
    resErrorTitle: "Error al enviar: sus datos siguen aquí", resLoginTitle: "Se requiere iniciar sesión",
    resLoginBody: "Su sesión falta o ha caducado. Su texto y archivos seleccionados siguen en esta página. Inicie sesión en una pestaña nueva, vuelva aquí y envíe de nuevo.",
    resRateBody: "Demasiados envíos. Espere {seconds} segundos e inténtelo de nuevo. Sus datos siguen aquí.",
    resTooLargeBody: "El envío supera el límite de tamaño ({max}). Quite o reduzca archivos e inténtelo de nuevo. Sus datos siguen aquí.",
    resTooManyBody: "Adjunte como máximo {max} archivos e inténtelo de nuevo. Sus datos siguen aquí.",
    resTypeBody: "Uno o más archivos tienen un tipo o contenido no aceptado. Quítelos e inténtelo de nuevo. Sus datos siguen aquí.",
    resAttachmentBody: "No se pudo completar la subida de archivos. Su texto y archivos siguen aquí; pulse Reintentar envío para continuar.",
    resForbiddenBody: "Esta cuenta o servicio no puede enviar pistas ahora mismo. Sus datos siguen aquí.",
    resUnavailableBody: "El servicio de envío no está disponible temporalmente. Sus datos siguen aquí; vuelva a intentarlo en breve.",
    resNetworkBody: "Compruebe su conexión e inténtelo de nuevo. Sus datos siguen aquí.",
    resInvalidBody: "El servidor rechazó parte del envío. Revise los campos de abajo e inténtelo de nuevo. Sus datos siguen aquí.",
    resGenericBody: "Algo salió mal. Sus datos siguen aquí; vuelva a intentarlo.",
    historySummary: "Mis envíos recientes", historyNote: "Los justificantes se guardan solo en este navegador y no contienen tokens de acceso. Expórtelos si necesita una copia.",
    historyExport: "Exportar justificantes", historyClear: "Borrar historial", historyEmpty: "Aún no hay envíos.",
    historyClearConfirm: "¿Borrar todos los justificantes guardados en este navegador?", toastCopied: "Justificante copiado.",
    toastCopyFailed: "No se pudo copiar automáticamente. Seleccione el texto del justificante y cópielo.",
    toastHistoryCleared: "Historial borrado.", toastFormCleared: "Formulario limpiado.",
    noScript: "Esta página necesita JavaScript para subir archivos y enviar una pista."
  };
  /* I18N_END */

  var state = {
    lang: 'en',
    countries: {},
    countriesLoaded: false,
    selectedIso3: '',
    countryOptions: [],
    activeCountryIndex: -1,
    files: [],
    fileIssues: [],
    errors: [],
    limits: copyLimits(DEFAULT_LIMITS),
    allowedExtensions: DEFAULT_EXTENSIONS.slice(),
    types: DEFAULT_TYPES.slice(),
    auth: { checked: false, checking: false, signedIn: false, username: '', available: true, error: false },
    statusLoading: false,
    statusPromise: null,
    statusSeq: 0,
    lastStatusAt: 0,
    urlContext: null,
    draftRestored: false,
    idempotencyKey: '',
    pendingToken: '',
    uploadCache: [],
    uploadProgress: null,
    receiptToken: '',
    lastReceipt: null,
    lastSubmission: null,
    resultMode: null,
    resultErrorKind: '',
    resultTitleKey: '',
    resultBodyKey: '',
    resultBodyParams: {},
    resultRetryable: false,
    resultLoginReady: false,
    submitting: false,
    ready: false,
    toastTimer: null,
    draftTimer: null
  };

  var el = {};

  function copyLimits(src) {
    return {
      maxFiles: src.maxFiles,
      maxFileBytes: src.maxFileBytes,
      maxTotalBytes: src.maxTotalBytes,
      chunkSize: src.chunkSize,
      maxDescriptionChars: src.maxDescriptionChars
    };
  }

  function $(id) { return document.getElementById(id); }

  function val(node) { return node ? String(node.value || '').trim() : ''; }

  function clearNode(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function mk(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function delay(ms) {
    return new Promise(function (resolve) { window.setTimeout(resolve, ms); });
  }

  function currentLang() {
    var l = '';
    try {
      if (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLang === 'function') l = window.GTAMAP_I18N.getLang();
    } catch (e) { l = ''; }
    if (!l) l = String(document.documentElement.lang || 'en').toLowerCase().split('-')[0];
    return LANGS.indexOf(l) >= 0 ? l : 'en';
  }

  function locale() {
    try {
      if (window.GTAMAP_I18N && typeof window.GTAMAP_I18N.getLocale === 'function') return window.GTAMAP_I18N.getLocale();
    } catch (e) { /* ignore */ }
    return LOCALES[state.lang] || 'en-US';
  }

  function fbT(key, params) {
    var pack = I18N[state.lang] || I18N.en || {};
    var s = pack[key];
    if (s === undefined) s = (I18N.en && I18N.en[key] !== undefined) ? I18N.en[key] : key;
    s = String(s);
    if (params) {
      s = s.replace(/\{(\w+)\}/g, function (m, k) {
        return (params[k] === undefined || params[k] === null) ? m : String(params[k]);
      });
    }
    return s;
  }

  function typeLabel(code) {
    var map = {
      data_error: 'typeData', data_correction: 'typeData', '数据纠错': 'typeData',
      missing: 'typeMissing', missing_data: 'typeMissing', '缺少国家或年份': 'typeMissing',
      boundary: 'typeBoundary', '边界不准确': 'typeBoundary',
      attribute: 'typeAttribute', '属性或代码错误': 'typeAttribute',
      feature: 'typeFeature', '功能建议': 'typeFeature',
      other: 'typeOther', '其他': 'typeOther'
    };
    return fbT(map[code] || 'typeOther');
  }

  function formatBytes(bytes) {
    bytes = Number(bytes) || 0;
    if (bytes < 1024) return Math.round(bytes) + ' B';
    var units = ['KB', 'MB', 'GB'];
    var v = bytes, i = -1;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    var digits = v >= 100 ? 0 : (v >= 10 && Math.floor(v) === v ? 0 : 1);
    try {
      return new Intl.NumberFormat(locale(), { maximumFractionDigits: digits }).format(v) + ' ' + units[i];
    } catch (e) {
      return (Math.round(v * 10) / 10) + ' ' + units[i];
    }
  }

  function formatDateTime(iso) {
    var d = iso ? new Date(iso) : new Date();
    if (isNaN(d.getTime())) return String(iso || '');
    try {
      return new Intl.DateTimeFormat(locale(), {
        year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
      }).format(d);
    } catch (e) {
      return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
    }
  }

  function hostOf(url) {
    try { return new URL(url).hostname; } catch (e) { return ''; }
  }

  function normalizeSource(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    var candidate = s;
    if (!/^https?:\/\//i.test(candidate)) {
      if (candidate.indexOf(' ') === -1 && /^[^\s\/]+\.[^\s\/]+/.test(candidate)) candidate = 'https://' + candidate;
      else return '';
    }
    try {
      var u = new URL(candidate);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname && u.hostname.indexOf('.') !== -1) return u.href;
    } catch (e) { /* invalid */ }
    return '';
  }

  function normalizeExtList(list) {
    var out = [];
    (list || []).forEach(function (x) {
      var s = String(x || '').toLowerCase().trim().replace(/^\./, '');
      if (s && out.indexOf(s) === -1) out.push(s);
    });
    return out;
  }

  function fileExt(name) {
    var s = String(name || '');
    var i = s.lastIndexOf('.');
    if (i <= 0 || i === s.length - 1) return '';
    return s.slice(i + 1).toLowerCase();
  }

  function isAllowedFile(file) {
    if (!state.allowedExtensions.length) return true;
    var ext = fileExt(file.name);
    return !!ext && state.allowedExtensions.indexOf(ext) !== -1;
  }

  function uploadKey(file) {
    return file.name + '\u0000' + file.size + '\u0000' + file.lastModified + '\u0000' + (file.type || '');
  }

  function getUploadRecord(file) {
    var key = uploadKey(file);
    for (var i = 0; i < state.uploadCache.length; i++) {
      if (state.uploadCache[i].key === key) {
        state.uploadCache[i].file = file;
        return state.uploadCache[i];
      }
    }
    var rec = {
      key: key, file: file, upload_id: '', upload_token: '', chunk_size: 0,
      chunk_count: 0, next_chunk: 0, status: 'new'
    };
    state.uploadCache.push(rec);
    return rec;
  }

  function dropUploadRecord(file) {
    var key = uploadKey(file);
    state.uploadCache = state.uploadCache.filter(function (r) { return r.key !== key; });
  }

  function resetUploadSession(rec) {
    rec.upload_id = '';
    rec.upload_token = '';
    rec.chunk_size = 0;
    rec.chunk_count = 0;
    rec.next_chunk = 0;
    rec.status = 'new';
  }

  function clearUploadCache() {
    state.uploadCache = [];
  }

  function clearReceiptMemory() {
    state.receiptToken = '';
    state.lastReceipt = null;
    state.lastSubmission = null;
  }

  function setLive(text) {
    if (!el.live) return;
    el.live.textContent = '';
    window.setTimeout(function () { if (el.live) el.live.textContent = text; }, 20);
  }

  function toast(text) {
    if (!el.toast) return;
    el.toast.textContent = text;
    el.toast.classList.add('is-on');
    if (state.toastTimer) window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () {
      if (el.toast) el.toast.classList.remove('is-on');
      state.toastTimer = null;
    }, 2800);
  }

  function scrollIntoView(node) {
    if (!node || !node.scrollIntoView) return;
    try { node.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    catch (e) { node.scrollIntoView(); }
  }

  function focusNode(node) {
    if (!node || !node.focus) return;
    try { node.focus({ preventScroll: true }); } catch (e) { try { node.focus(); } catch (e2) { /* ignore */ } }
  }

  /* ==========================================================================
   * Errors & network
   * ======================================================================== */
  function makeErr(kind, code, status, extra) {
    var e = new Error(code || kind || 'error');
    e.name = 'FeedbackError';
    e.kind = kind || 'generic';
    e.code = code || '';
    e.status = status || 0;
    extra = extra || {};
    e.retryAfter = extra.retryAfter;
    e.limit = extra.limit;
    e.fields = extra.fields || null;
    e.retryable = extra.retryable === true;
    e.stage = extra.stage || 'submit';
    return e;
  }

  function parseRetryAfter(header) {
    if (!header) return 0;
    var s = String(header).trim();
    if (/^\d+$/.test(s)) return Math.max(1, Math.min(3600, Number(s)));
    var d = Date.parse(s);
    if (!isNaN(d)) return Math.max(1, Math.min(3600, Math.ceil((d - Date.now()) / 1000)));
    return 0;
  }

  function request(url, opts, timeoutMs) {
    opts = opts || {};
    var controller = null;
    try { if (typeof AbortController !== 'undefined') controller = new AbortController(); } catch (e) { controller = null; }
    var timer = null, timedOut = false;
    if (controller) {
      opts.signal = controller.signal;
      timer = window.setTimeout(function () {
        timedOut = true;
        try { controller.abort(); } catch (e) { /* ignore */ }
      }, timeoutMs || 30000);
    }
    opts.credentials = 'same-origin';
    opts.cache = 'no-store';
    return fetch(url, opts).then(function (res) {
      return res.text().then(function (text) {
        var json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
        return {
          ok: !!res.ok, status: res.status, json: json, text: text,
          retryAfter: parseRetryAfter(res.headers.get('Retry-After'))
        };
      });
    }).then(function (r) {
      if (timer) window.clearTimeout(timer);
      return r;
    }, function () {
      if (timer) window.clearTimeout(timer);
      if (timedOut) throw makeErr('network', 'timeout', 0, { retryable: true });
      throw makeErr('network', 'network', 0, { retryable: true });
    });
  }

  function errorCode(json) {
    if (!json || typeof json !== 'object') return '';
    if (typeof json.error === 'string') return json.error;
    if (json.error && typeof json.error === 'object' && typeof json.error.code === 'string') return json.error.code;
    if (typeof json.code === 'string') return json.code;
    if (typeof json.detail === 'string' && /^[a-z0-9_.-]+$/i.test(json.detail)) return json.detail;
    if (json.detail && typeof json.detail === 'object' && typeof json.detail.code === 'string') return json.detail.code;
    return '';
  }

  function responseError(res, stage) {
    stage = stage || 'submit';
    var status = res.status || 0;
    var json = res.json || null;
    var code = String(errorCode(json) || '').toLowerCase();
    var kind = 'generic';
    if (status === 401 || /login|unauth|session/.test(code)) kind = 'auth';
    else if (status === 429 || /rate.?limit|too_many_requests|capacity_reached/.test(code)) kind = 'rate';
    else if (/too_many_files|file_count|max_files/.test(code)) kind = 'too_many';
    else if (status === 413 || /too_large|file_too_large|payload|size_limit/.test(code)) kind = 'too_large';
    else if (status === 415 || /unsupported|file_type|invalid_type/.test(code)) kind = 'type';
    else if (status === 403 || /forbidden|frozen/.test(code)) kind = 'forbidden';
    else if (status === 0) kind = 'network';
    else if (status >= 500) kind = 'unavailable';
    else if (status === 400 || status === 409 || status === 422) kind = 'invalid';

    if (stage === 'upload') {
      if (status === 404 || status === 410) { kind = 'attachment'; if (!code) code = 'upload_expired'; }
      else if (status === 409 || status === 422) {
        if (/invalid_file|invalid_content|unsupported|type/.test(code)) kind = 'type';
        else kind = 'attachment';
      } else if (kind === 'unavailable' || kind === 'network' || kind === 'invalid') kind = 'attachment';
    }

    var limit = state.limits.maxFileBytes;
    if (json && json.limits && typeof json.limits === 'object') {
      if (json.limits.max_total_bytes && /total/.test(code)) limit = Number(json.limits.max_total_bytes) || limit;
      else if (json.limits.max_file_bytes) limit = Number(json.limits.max_file_bytes) || limit;
      else if (json.limits.max_total_bytes) limit = Number(json.limits.max_total_bytes) || limit;
    }
    if (json && json.max_file_bytes) limit = Number(json.max_file_bytes) || limit;
    var retryAfter = res.retryAfter || 0;
    if (!retryAfter && json) retryAfter = Number(json.retry_after || json.retryAfter || 0) || 0;
    if (!retryAfter) retryAfter = 60;

    var fields = null;
    if (json) {
      if (json.fields && typeof json.fields === 'object') fields = json.fields;
      else if (typeof json.field === 'string') { fields = {}; fields[json.field] = 1; }
    }

    var retryable = (kind === 'auth' || kind === 'rate' || kind === 'attachment' || kind === 'unavailable' || kind === 'network');
    return makeErr(kind, code, status, {
      retryAfter: retryAfter, limit: limit, fields: fields, retryable: retryable, stage: stage
    });
  }

  function generateKey() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    } catch (e) { /* fall through */ }
    var bytes = new Uint8Array(16);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    var hex = [];
    for (var j = 0; j < 16; j++) hex.push(('0' + bytes[j].toString(16)).slice(-2));
    return hex.slice(0, 4).join('') + '-' + hex.slice(4, 6).join('') + '-' + hex.slice(6, 8).join('') + '-' +
      hex.slice(8, 10).join('') + '-' + hex.slice(10, 16).join('');
  }

  function generateReceiptToken() {
    var bytes = new Uint8Array(32);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < 32; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    var raw = '';
    for (var j = 0; j < bytes.length; j++) raw += String.fromCharCode(bytes[j]);
    try {
      return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    } catch (e) {
      return generateKey() + generateKey();
    }
  }

  function clearPendingAttempt() {
    state.idempotencyKey = '';
    state.pendingToken = '';
  }

  /* ==========================================================================
   * i18n rendering
   * ======================================================================== */
  function renderI18n() {
    state.lang = currentLang();
    var nodes = document.querySelectorAll('[data-fb-i18n]');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].textContent = fbT(nodes[i].getAttribute('data-fb-i18n'));
    }
    var attrNodes = document.querySelectorAll('[data-fb-i18n-attr]');
    for (var a = 0; a < attrNodes.length; a++) {
      var specs = String(attrNodes[a].getAttribute('data-fb-i18n-attr') || '').split(',');
      for (var s = 0; s < specs.length; s++) {
        var spec = specs[s].trim();
        var colon = spec.indexOf(':');
        if (colon <= 0) continue;
        var attr = spec.slice(0, colon).trim();
        var key = spec.slice(colon + 1).trim();
        if (attr && key) attrNodes[a].setAttribute(attr, fbT(key));
      }
    }
    document.title = fbT('title');
    var meta = $('fb-meta-desc');
    if (meta) meta.setAttribute('content', fbT('metaDesc'));
    refreshDynamicUi();
  }

  function refreshDynamicUi() {
    renderAccess();
    renderFileHint();
    updateTextMode();
    updateCounter();
    renderContextNote();
    renderDraftNote();
    renderCountryMatch();
    renderFileIssues();
    renderFiles();
    renderErrors();
    renderResult();
    renderSubmitButton();
    renderProgress();
    updateLoginTargets();
    renderHistory();
  }

  function refreshCountryDisplay() {
    if (!state.selectedIso3 || !el.country) return;
    var parsed = resolveCountry(el.country.value);
    if (el.country.value === '' || parsed.iso3 === state.selectedIso3) {
      var nm = countryName(state.selectedIso3, state.lang);
      if (nm) el.country.value = nm + ' (' + state.selectedIso3 + ')';
    }
  }

  function handleLangChange() {
    refreshCountryDisplay();
    renderI18n();
  }

  /* ==========================================================================
   * Country lookup / combobox
   * ======================================================================== */
  function countryName(iso, lang) {
    var c = state.countries[iso];
    if (!c) return '';
    return c[lang] || c.en || '';
  }

  function resolveCountry(raw) {
    raw = String(raw || '').trim();
    if (!raw) return { iso3: '', name: '' };
    var m = /^([A-Za-z]{3})$/.exec(raw);
    if (m) {
      var iso = m[1].toUpperCase();
      if (state.countries[iso] || !state.countriesLoaded) return { iso3: iso, name: countryName(iso, state.lang) };
    }
    m = /\(([A-Za-z]{3})\)\s*$/.exec(raw);
    if (m) {
      var iso2 = m[1].toUpperCase();
      if (state.countries[iso2]) return { iso3: iso2, name: countryName(iso2, state.lang) };
    }
    var low = raw.toLowerCase();
    var codes = Object.keys(state.countries);
    for (var i = 0; i < codes.length; i++) {
      var c = state.countries[codes[i]];
      if (!c) continue;
      if ((c.en && String(c.en).toLowerCase() === low) || (c[state.lang] && String(c[state.lang]).toLowerCase() === low)) {
        return { iso3: codes[i], name: c[state.lang] || c.en || '' };
      }
    }
    return { iso3: '', name: '' };
  }

  function loadCountries() {
    return fetch('assets/data/country-names-i18n.json', { credentials: 'same-origin', cache: 'force-cache' }).then(function (res) {
      if (!res.ok) return null;
      return res.json();
    }).then(function (json) {
      if (json && json.names && typeof json.names === 'object') {
        state.countries = json.names;
        state.countriesLoaded = true;
        if (state.selectedIso3) {
          var nm = countryName(state.selectedIso3, state.lang);
          if (nm && (el.country.value === state.selectedIso3 || resolveCountry(el.country.value).iso3 === state.selectedIso3)) {
            el.country.value = nm + ' (' + state.selectedIso3 + ')';
          }
        }
        renderCountryMatch();
        if (el.countryMenu && !el.countryMenu.hidden) renderCountryMenu();
        renderContextNote();
        renderHistory();
      }
    }).catch(function () { /* free-text + ISO3 fallback */ });
  }

  function renderCountryMatch() {
    if (!el.countryMatch || !el.country) return;
    var raw = val(el.country);
    el.countryMatch.className = 'fb-match';
    if (!raw) { el.countryMatch.textContent = ''; state.selectedIso3 = ''; return; }
    var r = resolveCountry(raw);
    if (r.iso3) {
      state.selectedIso3 = r.iso3;
      el.countryMatch.textContent = fbT('countryMatch', { name: r.name || r.iso3, iso3: r.iso3 });
      el.countryMatch.className = 'fb-match fb-match--ok';
    } else {
      state.selectedIso3 = '';
      el.countryMatch.textContent = fbT('countryNoMatch');
      el.countryMatch.className = 'fb-match fb-match--warn';
    }
  }

  function filterCountries(query) {
    var q = String(query || '').trim().toLowerCase();
    var list = [];
    var codes = Object.keys(state.countries);
    for (var i = 0; i < codes.length; i++) {
      var iso = codes[i], c = state.countries[iso];
      if (!c) continue;
      var cur = String(c[state.lang] || c.en || '');
      var en = String(c.en || '');
      if (!q || iso.toLowerCase().indexOf(q) === 0 || cur.toLowerCase().indexOf(q) !== -1 || en.toLowerCase().indexOf(q) !== -1) {
        var score = 2;
        if (iso.toLowerCase().indexOf(q) === 0) score = 0;
        else if (cur.toLowerCase().indexOf(q) === 0) score = 1;
        list.push({ iso: iso, name: cur, alt: (state.lang !== 'en' ? en : ''), score: score });
      }
    }
    list.sort(function (a, b) { return a.score - b.score || a.name.localeCompare(b.name, locale()); });
    return list.slice(0, 12);
  }

  function closeCountryMenu() {
    if (!el.countryMenu) return;
    el.countryMenu.hidden = true;
    clearNode(el.countryMenu);
    state.countryOptions = [];
    state.activeCountryIndex = -1;
    if (el.country) el.country.setAttribute('aria-expanded', 'false');
    if (el.country) el.country.removeAttribute('aria-activedescendant');
  }

  function renderCountryMenu() {
    if (!el.countryMenu || !el.country) return;
    var list = filterCountries(val(el.country));
    clearNode(el.countryMenu);
    state.countryOptions = list.map(function (x) { return x.iso; });
    if (!list.length) {
      state.activeCountryIndex = -1;
      closeCountryMenu();
      return;
    }
    if (state.activeCountryIndex >= list.length || state.activeCountryIndex < 0) state.activeCountryIndex = -1;
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var li = document.createElement('li');
      li.className = 'fb-combobox__opt' + (i === state.activeCountryIndex ? ' is-active' : '');
      li.id = 'fb-country-opt-' + i;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', i === state.activeCountryIndex ? 'true' : 'false');
      li.setAttribute('data-iso', item.iso);
      li.appendChild(mk('span', 'fb-combobox__iso', item.iso));
      li.appendChild(mk('span', 'fb-combobox__name', item.name));
      if (item.alt) li.appendChild(mk('span', 'fb-combobox__alt', item.alt));
      el.countryMenu.appendChild(li);
    }
    el.countryMenu.hidden = false;
    el.country.setAttribute('aria-expanded', 'true');
    if (state.activeCountryIndex >= 0) {
      el.country.setAttribute('aria-activedescendant', 'fb-country-opt-' + state.activeCountryIndex);
      var activeOpt = $('fb-country-opt-' + state.activeCountryIndex);
      if (activeOpt && activeOpt.scrollIntoView) {
        try { activeOpt.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
      }
    } else {
      el.country.removeAttribute('aria-activedescendant');
    }
  }

  function selectCountry(iso) {
    if (!iso || !state.countries[iso]) return;
    el.country.value = (countryName(iso, state.lang) || iso) + ' (' + iso + ')';
    state.selectedIso3 = iso;
    closeCountryMenu();
    renderCountryMatch();
    clearFieldError('fb-country');
    clearPendingAttempt();
    saveDraftSoon();
  }

  function handleCountryKey(e) {
    var key = e.key;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      e.preventDefault();
      if (el.countryMenu.hidden) {
        state.activeCountryIndex = key === 'ArrowDown' ? 0 : Math.max(0, filterCountries(val(el.country)).length - 1);
        renderCountryMenu();
      } else {
        var len = state.countryOptions.length;
        if (!len) return;
        var step = key === 'ArrowDown' ? 1 : -1;
        state.activeCountryIndex = (state.activeCountryIndex + step + len) % len;
        renderCountryMenu();
      }
    } else if (key === 'Enter') {
      if (!el.countryMenu.hidden && state.activeCountryIndex >= 0 && state.countryOptions[state.activeCountryIndex]) {
        e.preventDefault();
        selectCountry(state.countryOptions[state.activeCountryIndex]);
      }
    } else if (key === 'Escape') {
      if (!el.countryMenu.hidden) { e.preventDefault(); closeCountryMenu(); }
    } else if (key === 'Tab') {
      closeCountryMenu();
    }
  }

  /* ==========================================================================
   * Access / status
   * ======================================================================== */
  function loginHref() {
    var next = window.location.pathname + window.location.search + window.location.hash;
    return API.login + '?next=' + encodeURIComponent(next);
  }

  function updateLoginTargets() {
    var href = loginHref();
    if (el.loginLink) {
      el.loginLink.href = href;
      el.loginLink.target = '_blank';
      el.loginLink.rel = 'noopener noreferrer';
    }
    if (el.resultLogin) {
      el.resultLogin.href = href;
      el.resultLogin.target = '_blank';
      el.resultLogin.rel = 'noopener noreferrer';
    }
  }

  function signedInTitle() {
    return state.auth.username
      ? fbT('authSignedIn', { username: state.auth.username })
      : fbT('authSignedInUnknown');
  }

  function authRequiredHint() {
    return !!(state.resultMode === 'error' && state.resultErrorKind === 'auth' && !state.resultLoginReady);
  }

  function renderAccess() {
    if (!el.access) return;
    el.access.classList.remove('is-ok', 'is-warn');
    var showLogin = false, showRetry = false, title = '', desc = '', warn = false;
    var checking = state.auth.checking && !state.auth.checked;
    if (checking) {
      title = fbT('authChecking');
      /* Status check can be slow; keep sign-in available while it is pending. */
      showLogin = true;
    } else if (state.auth.signedIn) {
      title = signedInTitle();
      if (state.auth.available === false) {
        desc = fbT('authUnavailableDesc');
        showRetry = true;
        warn = true;
      }
    } else if (authRequiredHint()) {
      title = fbT('resLoginTitle');
      desc = fbT('resLoginBody');
      showLogin = true;
      warn = true;
    } else if (state.auth.available === false) {
      title = fbT('authUnavailableTitle');
      desc = fbT('authUnavailableDesc');
      showLogin = true;
      showRetry = true;
      warn = true;
    } else if (state.auth.error) {
      title = fbT('authGuestTitle');
      desc = fbT('authCheckErrorDesc');
      showLogin = true;
      showRetry = true;
      warn = true;
    } else {
      title = fbT('authGuestTitle');
      desc = fbT('authGuestDesc');
      showLogin = true;
    }
    el.accessTitle.textContent = title;
    el.accessDesc.textContent = desc;
    el.accessDesc.hidden = !desc;
    if (warn) el.access.classList.add('is-warn');
    else if (!checking && state.auth.signedIn) el.access.classList.add('is-ok');
    el.loginLink.hidden = !showLogin;
    el.authRetry.hidden = !showRetry;
    var busy = state.auth.checking ? 'true' : 'false';
    el.access.setAttribute('aria-busy', busy);
    if (el.accessCopy) el.accessCopy.setAttribute('aria-busy', busy);
    updateLoginTargets();
  }

  function applyStatus(j) {
    if (!j || typeof j !== 'object') return;
    if (typeof j.available === 'boolean') state.auth.available = j.available;
    /* First write may initialize tables; initialized:false must not block submission. */
    if (j.initialized === false && state.auth.available === false) state.auth.available = true;
    if (typeof j.authenticated === 'boolean') {
      state.auth.signedIn = j.authenticated;
      state.auth.username = j.username ? String(j.username) : '';
    } else if (typeof j.username === 'string') {
      state.auth.signedIn = true;
      state.auth.username = j.username;
    } else if (j.username === null) {
      state.auth.signedIn = false;
      state.auth.username = '';
    }
    var lim = j.limits && typeof j.limits === 'object' ? j.limits : null;
    if (lim) {
      if (Number(lim.max_files) > 0) state.limits.maxFiles = Math.floor(Number(lim.max_files));
      if (Number(lim.max_file_bytes) > 0) state.limits.maxFileBytes = Math.floor(Number(lim.max_file_bytes));
      if (Number(lim.max_total_bytes) > 0) state.limits.maxTotalBytes = Math.floor(Number(lim.max_total_bytes));
      if (Number(lim.chunk_size) > 0) state.limits.chunkSize = Math.floor(Number(lim.chunk_size));
      if (Number(lim.max_description_chars) > 0) state.limits.maxDescriptionChars = Math.floor(Number(lim.max_description_chars));
    }
    var ext = normalizeExtList(Array.isArray(j.allowed_extensions) ? j.allowed_extensions : []);
    if (ext.length) state.allowedExtensions = ext;
    if (Array.isArray(j.types) && j.types.length) {
      var allowed = [];
      j.types.forEach(function (t) {
        t = String(t || '').trim();
        if (DEFAULT_TYPES.indexOf(t) !== -1 && allowed.indexOf(t) === -1) allowed.push(t);
      });
      if (allowed.length) state.types = allowed;
    }
  }

  function postStatusCheck() {
    if (!(state.auth.signedIn && state.resultMode === 'error' && state.resultErrorKind === 'auth' && !state.resultLoginReady)) return;
    state.resultLoginReady = true;
    renderResult();
    renderAccess();
    updateLoginTargets();
    setLive(state.auth.username
      ? fbT('resReadyAfterLogin', { username: state.auth.username })
      : fbT('authSignedInUnknown'));
  }

  function loadStatus(force) {
    if (state.statusLoading && !force) return state.statusPromise;
    /* Ignore stale responses when focus/visibility checks overlap. */
    var seq = (state.statusSeq || 0) + 1;
    state.statusSeq = seq;
    state.statusLoading = true;
    state.lastStatusAt = Date.now();
    state.auth.checking = true;
    renderAccess();
    var p = request(API.status, { method: 'GET', headers: { 'Accept': 'application/json' } }, 8000).then(function (res) {
      if (seq !== state.statusSeq) return;
      if (res.json && typeof res.json === 'object' && (res.ok || res.status === 503)) {
        applyStatus(res.json);
        if (!res.ok) state.auth.available = false;
        state.auth.checked = true;
        state.auth.error = false;
      } else if (res.status === 404) {
        state.auth.checked = true;
        state.auth.error = false;
      } else {
        state.auth.checked = true;
        state.auth.error = true;
      }
    }).catch(function () {
      if (seq !== state.statusSeq) return;
      state.auth.checked = true;
      state.auth.error = true;
    }).then(function () {
      if (seq !== state.statusSeq) return;
      state.statusLoading = false;
      state.auth.checking = false;
      renderAccess();
      renderFileHint();
      renderFiles();
      updateTextMode();
      updateCounter();
      renderResult();
      postStatusCheck();
    });
    state.statusPromise = p;
    return p;
  }

  function maybeRefreshAuth() {
    if (state.submitting || state.statusLoading) return;
    if (state.auth.signedIn && !(state.resultMode === 'error' && state.resultErrorKind === 'auth')) return;
    if (Date.now() - state.lastStatusAt < 1000) return;
    loadStatus(true);
  }

  /* ==========================================================================
   * Files
   * ======================================================================== */
  function renderFileHint() {
    if (el.fileHint) {
      el.fileHint.textContent = fbT('fileHint', {
        files: state.limits.maxFiles,
        size: formatBytes(state.limits.maxFileBytes),
        total: formatBytes(state.limits.maxTotalBytes)
      });
    }
    if (el.fileTypes) {
      el.fileTypes.textContent = fbT('fileTypes', {
        list: state.allowedExtensions.map(function (x) { return x.toUpperCase(); }).join(', ')
      }) + ' ' + fbT('fileAdvice');
    }
    if (el.filesInput) {
      var accept = state.allowedExtensions.map(function (x) { return '.' + x; }).join(',');
      if (accept) el.filesInput.setAttribute('accept', accept);
    }
  }

  function updateTextMode() {
    if (!el.desc) return;
    var hasFiles = state.files.length > 0;
    if (el.textOptional) el.textOptional.textContent = fbT(hasFiles ? 'textOptional' : 'textRequired');
    el.desc.setAttribute('aria-required', hasFiles ? 'false' : 'true');
  }

  function updateCounter() {
    if (!el.descCount || !el.desc) return;
    var n = el.desc.value.length;
    var max = state.limits.maxDescriptionChars;
    el.descCount.textContent = fbT('counter', { n: n, max: max });
    el.descCount.className = 'fb-counter' + (n > max ? ' is-over' : '');
  }

  function renderFiles() {
    if (!el.fileList) return;
    clearNode(el.fileList);
    if (!state.files.length) {
      if (el.fileLimits) { el.fileLimits.hidden = true; el.fileLimits.textContent = ''; }
      updateLoginTargets();
      return;
    }
    if (el.fileLimits) {
      el.fileLimits.hidden = false;
      el.fileLimits.textContent = state.files.length + ' / ' + state.limits.maxFiles;
    }
    state.files.forEach(function (file, index) {
      var li = mk('li', 'fb-file');
      var ext = fileExt(file.name) || 'file';
      li.appendChild(mk('span', 'fb-file__icon', ext.slice(0, 4)));
      var main = mk('span', 'fb-file__main');
      main.appendChild(mk('span', 'fb-file__name', file.name));
      main.appendChild(mk('span', 'fb-file__meta', formatBytes(file.size)));
      li.appendChild(main);
      var btn = mk('button', 'fb-file__remove', '×');
      btn.type = 'button';
      btn.disabled = state.submitting;
      btn.setAttribute('aria-label', fbT('removeFile', { name: file.name }));
      btn.setAttribute('data-index', String(index));
      li.appendChild(btn);
      el.fileList.appendChild(li);
    });
    updateLoginTargets();
  }

  function addFileIssue(key, params) {
    state.fileIssues.push({ key: key, params: params || {} });
  }

  function renderFileIssues() {
    if (!el.fileIssues) return;
    clearNode(el.fileIssues);
    if (!state.fileIssues.length) { el.fileIssues.hidden = true; return; }
    var ul = document.createElement('ul');
    state.fileIssues.forEach(function (issue) {
      ul.appendChild(mk('li', '', fbT(issue.key, issue.params)));
    });
    el.fileIssues.appendChild(ul);
    el.fileIssues.hidden = false;
  }

  function addFiles(fileList) {
    if (state.submitting || !fileList || !fileList.length) return;
    clearAllErrors();
    var incoming = Array.prototype.slice.call(fileList);
    var seen = {};
    state.files.forEach(function (f) { seen[uploadKey(f)] = true; });
    var total = state.files.reduce(function (sum, f) { return sum + f.size; }, 0);
    var tooManyAdded = false, totalAdded = false;

    for (var i = 0; i < incoming.length; i++) {
      var file = incoming[i];
      if (!file) continue;
      var key = uploadKey(file);
      if (seen[key]) { addFileIssue('errFileDuplicate', { name: file.name }); continue; }
      if (state.files.length >= state.limits.maxFiles) {
        if (!tooManyAdded) { addFileIssue('errTooManyFiles', { max: state.limits.maxFiles }); tooManyAdded = true; }
        break;
      }
      if (file.size <= 0) { addFileIssue('errFileEmpty', { name: file.name }); continue; }
      if (file.size > state.limits.maxFileBytes) {
        addFileIssue('errFileTooLarge', { name: file.name, size: formatBytes(file.size), max: formatBytes(state.limits.maxFileBytes) });
        continue;
      }
      if (!isAllowedFile(file)) { addFileIssue('errFileType', { name: file.name }); continue; }
      if (total + file.size > state.limits.maxTotalBytes) {
        if (!totalAdded) {
          addFileIssue('errTotalSize', { size: formatBytes(total + file.size), max: formatBytes(state.limits.maxTotalBytes) });
          totalAdded = true;
        }
        continue;
      }
      state.files.push(file);
      seen[key] = true;
      total += file.size;
    }

    clearPendingAttempt();
    renderFileIssues();
    renderFiles();
    updateTextMode();
    updateCounter();
    renderErrors();
    saveDraftSoon();
    if (state.fileIssues.length) setLive(fbT(state.fileIssues[0].key, state.fileIssues[0].params));
  }

  function removeFile(index) {
    if (state.submitting) return;
    var file = state.files[index];
    if (!file) return;
    dropUploadRecord(file);
    state.files.splice(index, 1);
    clearPendingAttempt();
    state.fileIssues = [];
    state.errors = state.errors.filter(function (e) { return !(e.id === 'fb-desc' && e.key === 'errNeedContent'); });
    renderFileIssues();
    renderFiles();
    updateTextMode();
    updateCounter();
    renderErrors();
    saveDraftSoon();
  }

  /* ==========================================================================
   * Draft & URL context
   * ======================================================================== */
  function readDraft() {
    try {
      var raw = window.localStorage.getItem(STORAGE_DRAFT);
      if (!raw) return null;
      var d = JSON.parse(raw);
      if (!d || typeof d !== 'object') return null;
      return d;
    } catch (e) { return null; }
  }

  function saveDraftNow() {
    if (!state.ready) return;
    /* Draft saves only description + selected options; never source URL, contact_email, files or tokens. */
    var d = {
      text: val(el.desc),
      type: val(el.type) || 'data_error',
      country: val(el.country),
      iso3: resolveCountry(val(el.country)).iso3,
      level: val(el.level),
      year: val(el.year),
      savedAt: Date.now()
    };
    var hasContent = !!(d.text || d.country || d.iso3 || d.level || d.year || (d.type && d.type !== 'data_error'));
    try {
      if (hasContent) window.localStorage.setItem(STORAGE_DRAFT, JSON.stringify(d));
      else window.localStorage.removeItem(STORAGE_DRAFT);
    } catch (e) { /* storage unavailable */ }
  }

  function cancelDraftTimer() {
    if (state.draftTimer) {
      window.clearTimeout(state.draftTimer);
      state.draftTimer = null;
    }
  }

  function saveDraftSoon() {
    cancelDraftTimer();
    state.draftTimer = window.setTimeout(function () {
      state.draftTimer = null;
      saveDraftNow();
    }, 300);
  }

  function clearDraftStorage() {
    try { window.localStorage.removeItem(STORAGE_DRAFT); } catch (e) { /* ignore */ }
  }

  function clearUrlContextParams() {
    try {
      if (!window.history || typeof window.history.replaceState !== 'function') return;
      var url = new URL(window.location.href);
      ['iso3', 'country', 'year', 'level', 'type', 'source', 'source_url'].forEach(function (key) {
        url.searchParams.delete(key);
      });
      var next = url.pathname + (url.search || '') + (url.hash || '');
      window.history.replaceState(window.history.state, '', next);
    } catch (e) { /* ignore */ }
  }

  function readUrlContext() {
    var ctx = {};
    try {
      var q = new URLSearchParams(window.location.search || '');
      var iso = String(q.get('iso3') || '').trim().toUpperCase();
      if (/^[A-Z]{3}$/.test(iso)) ctx.iso3 = iso;
      var y = String(q.get('year') || '').trim();
      if (/^\d{4}$/.test(y) && Number(y) >= 1900 && Number(y) <= 2100) ctx.year = y;
      var lv = String(q.get('level') || '').trim().toLowerCase();
      if (lv === 'adm0' || lv === 'adm1' || lv === 'adm2') ctx.level = lv.toUpperCase();
      var srcRaw = q.get('source_url') || q.get('source') || '';
      var src = normalizeSource(srcRaw);
      if (src) ctx.sourceUrl = src;
      var tp = String(q.get('type') || '').trim().toLowerCase();
      var typeAliases = {
        data_error: 'data_error', data_correction: 'data_error', correction: 'data_error',
        missing: 'missing', missing_data: 'missing',
        boundary: 'boundary', attribute: 'attribute', feature: 'feature', other: 'other'
      };
      if (typeAliases[tp] && state.types.indexOf(typeAliases[tp]) !== -1) ctx.type = typeAliases[tp];
      if (q.get('country') && !ctx.iso3) {
        var c = resolveCountry(q.get('country'));
        if (c.iso3) ctx.iso3 = c.iso3;
      }
    } catch (e) { ctx = {}; }
    return ctx;
  }

  function hasContext(ctx) {
    return !!(ctx && (ctx.iso3 || ctx.year || ctx.level || ctx.sourceUrl || ctx.type));
  }

  function contextParts(obj) {
    if (!obj) return '';
    var parts = [];
    var iso = obj.iso3 || '';
    if (iso) {
      var nm = countryName(iso, state.lang);
      parts.push(nm ? nm + ' (' + iso + ')' : iso);
    } else if (obj.country) {
      parts.push(String(obj.country));
    }
    if (obj.level) parts.push(String(obj.level));
    if (obj.year) parts.push(String(obj.year));
    if (obj.source_url || obj.sourceUrl) {
      var h = hostOf(obj.source_url || obj.sourceUrl);
      if (h) parts.push(h);
    }
    return parts.join(' · ');
  }

  function restorePrefill() {
    var draft = readDraft();
    var ctx = readUrlContext();
    state.urlContext = hasContext(ctx) ? ctx : null;

    if (ctx.type && state.types.indexOf(ctx.type) !== -1) el.type.value = ctx.type;
    else if (draft && draft.type && state.types.indexOf(String(draft.type)) !== -1) el.type.value = String(draft.type);

    if (ctx.iso3) {
      el.country.value = ctx.iso3;
      state.selectedIso3 = ctx.iso3;
    } else if (draft) {
      el.country.value = String(draft.country || draft.iso3 || '');
      state.selectedIso3 = draft.iso3 ? String(draft.iso3).toUpperCase() : resolveCountry(el.country.value).iso3;
    }

    if (ctx.level) el.level.value = ctx.level;
    else if (draft && /^(ADM0|ADM1|ADM2)$/i.test(String(draft.level || ''))) el.level.value = String(draft.level).toUpperCase();

    if (ctx.year) el.year.value = ctx.year;
    else if (draft && /^\d{4}$/.test(String(draft.year || ''))) el.year.value = String(draft.year);

    if (ctx.sourceUrl) el.source.value = ctx.sourceUrl;

    if (draft && typeof draft.text === 'string') el.desc.value = draft.text;

    state.draftRestored = !!(draft && (
      (typeof draft.text === 'string' && draft.text.trim()) ||
      (!ctx.iso3 && (draft.iso3 || draft.country)) ||
      (!ctx.level && draft.level) || (!ctx.year && draft.year) ||
      (!ctx.type && draft.type && draft.type !== 'data_error')
    ));

    if (state.selectedIso3 && state.countriesLoaded) refreshCountryDisplay();
  }

  function renderContextNote() {
    if (!el.contextNote) return;
    var text = state.urlContext ? contextParts(state.urlContext) : '';
    if (text) {
      el.contextNote.hidden = false;
      el.contextNote.textContent = fbT('contextNote', { summary: text });
    } else {
      el.contextNote.hidden = true;
      el.contextNote.textContent = '';
    }
  }

  function renderDraftNote() {
    if (!el.draftNote) return;
    if (state.draftRestored) {
      el.draftNote.hidden = false;
      el.draftNote.textContent = fbT('draftRestored');
    } else {
      el.draftNote.hidden = true;
      el.draftNote.textContent = '';
    }
  }

  /* ==========================================================================
   * Validation & error rendering
   * ======================================================================== */
  function clearAllErrors() {
    state.errors = [];
    state.fileIssues = [];
    renderErrors();
  }

  function addError(id, key, params) {
    for (var i = 0; i < state.errors.length; i++) {
      if (state.errors[i].id === id && state.errors[i].key === key) return;
    }
    state.errors.push({ id: id, key: key, params: params || {} });
  }

  function clearFieldError(id, key) {
    var before = state.errors.length;
    state.errors = state.errors.filter(function (e) {
      if (e.id !== id) return true;
      if (key && e.key !== key) return true;
      return false;
    });
    if (before !== state.errors.length) renderErrors();
  }

  function validate() {
    state.errors = [];
    state.fileIssues = [];
    var text = val(el.desc);
    var files = state.files;
    var maxChars = state.limits.maxDescriptionChars;

    if (!files.length && !text) {
      if (normalizeSource(val(el.source))) addError('fb-desc', 'errSourceOnly');
      else addError('fb-desc', 'errNeedContent');
    }
    if (text.length > maxChars) addError('fb-desc', 'errTextLong', { n: text.length, max: maxChars });

    if (files.length > state.limits.maxFiles) addFileIssue('errTooManyFiles', { max: state.limits.maxFiles });
    var total = 0;
    files.forEach(function (f) {
      total += f.size;
      if (f.size <= 0) addFileIssue('errFileEmpty', { name: f.name });
      else if (f.size > state.limits.maxFileBytes) addFileIssue('errFileTooLarge', { name: f.name, size: formatBytes(f.size), max: formatBytes(state.limits.maxFileBytes) });
      if (!isAllowedFile(f)) addFileIssue('errFileType', { name: f.name });
    });
    if (total > state.limits.maxTotalBytes) addFileIssue('errTotalSize', { size: formatBytes(total), max: formatBytes(state.limits.maxTotalBytes) });

    var srcRaw = val(el.source);
    var normSrc = srcRaw ? normalizeSource(srcRaw) : '';
    if (srcRaw && (!normSrc || normSrc.length > 2048)) addError('fb-source', 'errSource');
    var yearRaw = val(el.year);
    if (yearRaw) {
      if (!/^\d{4}$/.test(yearRaw) || Number(yearRaw) < 1900 || Number(yearRaw) > 2100) addError('fb-year', 'errYear');
    }
    var email = val(el.contact);
    if (email && !EMAIL_RE.test(email)) addError('fb-contact', 'errEmail');
    if (!el.consent.checked) addError('fb-consent', 'errConsent');

    renderErrors();
    if (state.errors.length || state.fileIssues.length) {
      if (el.errorSummary) {
        el.errorSummary.hidden = false;
        scrollIntoView(el.errorSummary);
        focusNode(el.errorSummary);
      }
      var n = state.errors.length + state.fileIssues.length;
      setLive(fbT('errSummary') + ' (' + n + ')');
      return false;
    }
    return true;
  }

  function applyServerFieldErrors(err) {
    if (!err || !err.fields) return;
    var map = {
      description: 'fb-desc', text: 'fb-desc', feedback_type: 'fb-type', type: 'fb-type',
      source_url: 'fb-source', source: 'fb-source', year: 'fb-year',
      contact_email: 'fb-contact', contact: 'fb-contact', consent: 'fb-consent'
    };
    var keys = Object.keys(err.fields);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k === 'attachments' || k === 'files' || k === 'file') {
        state.fileIssues.push({ key: 'errServerField', params: {} });
      } else if (map[k]) {
        addError(map[k], 'errServerField');
      }
    }
    renderErrors();
  }

  function renderErrors() {
    if (!el.errorSummary) return;
    var inlineIds = ['fb-error-desc', 'fb-error-source', 'fb-error-year', 'fb-error-contact', 'fb-error-consent'];
    inlineIds.forEach(function (id) {
      var node = $(id);
      if (node) { node.hidden = true; node.textContent = ''; }
    });
    ['fb-desc', 'fb-source', 'fb-year', 'fb-contact', 'fb-consent', 'fb-country', 'fb-type'].forEach(function (id) {
      var node = $(id);
      if (node) { node.classList.remove('is-invalid'); node.removeAttribute('aria-invalid'); }
    });
    if (el.drop) el.drop.classList.remove('is-invalid');
    clearNode(el.errorSummaryList);

    var inlineMap = {
      'fb-desc': 'fb-error-desc', 'fb-source': 'fb-error-source', 'fb-year': 'fb-error-year',
      'fb-contact': 'fb-error-contact', 'fb-consent': 'fb-error-consent'
    };
    var inlineText = {};
    state.errors.forEach(function (item) {
      var msg = fbT(item.key, item.params);
      if (inlineMap[item.id]) {
        inlineText[item.id] = (inlineText[item.id] ? inlineText[item.id] + ' ' : '') + msg;
      }
      if (item.key === 'errNeedContent' && el.drop) el.drop.classList.add('is-invalid');
      var ctrl = $(item.id);
      if (ctrl) { ctrl.classList.add('is-invalid'); ctrl.setAttribute('aria-invalid', 'true'); }
    });
    Object.keys(inlineText).forEach(function (fieldId) {
      var node = $(inlineMap[fieldId]);
      if (node) { node.textContent = inlineText[fieldId]; node.hidden = false; }
    });
    if (state.fileIssues.length && el.drop) el.drop.classList.add('is-invalid');

    var all = [];
    state.errors.forEach(function (item) { all.push({ href: '#' + item.id, text: fbT(item.key, item.params) }); });
    state.fileIssues.forEach(function (item) { all.push({ href: '#fb-choose-files', text: fbT(item.key, item.params) }); });

    if (!all.length) {
      el.errorSummary.hidden = true;
      return;
    }
    all.forEach(function (entry) {
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = entry.href;
      a.textContent = entry.text;
      li.appendChild(a);
      el.errorSummaryList.appendChild(li);
    });
    el.errorSummary.hidden = false;
  }

  /* ==========================================================================
   * Upload pipeline
   * ======================================================================== */
  function createUploadSession(rec) {
    if (rec.upload_id && rec.upload_token && rec.chunk_count > 0) return Promise.resolve();
    var spec = { filename: rec.file.name, size_bytes: rec.file.size };
    if (rec.file.type) spec.content_type = rec.file.type;
    return request(API.uploads, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(spec)
    }, 30000).then(function (res) {
      if (!res.ok) throw responseError(res, 'upload');
      var j = res.json || {};
      var id = j.upload_id ? String(j.upload_id) : '';
      var token = j.upload_token ? String(j.upload_token) : '';
      var chunkSize = Math.floor(Number(j.chunk_size) || 0);
      var chunkCount = Math.floor(Number(j.chunk_count) || 0);
      if (!id || !token || chunkSize <= 0 || chunkCount <= 0) {
        throw makeErr('attachment', 'bad_upload_session', res.status, { retryable: true, stage: 'upload' });
      }
      rec.upload_id = id;
      rec.upload_token = token;
      rec.chunk_size = chunkSize;
      rec.chunk_count = chunkCount;
      rec.next_chunk = 0;
      rec.status = 'uploading';
    });
  }

  function updateProgress(current, total, percent) {
    state.uploadProgress = { current: current, total: total, percent: Math.max(0, Math.min(100, Math.round(percent || 0))) };
    renderProgress();
  }

  function sendChunk(url, token, blob, isRetry) {
    return request(url, {
      method: 'POST',
      headers: { 'X-Upload-Token': token, 'Content-Type': 'application/octet-stream', 'Accept': 'application/json' },
      body: blob
    }, 60000).then(function (res) {
      if (res.ok) return res;
      var err = responseError(res, 'upload');
      if (!isRetry && res.status >= 500) {
        return delay(600).then(function () { return sendChunk(url, token, blob, true); });
      }
      throw err;
    }, function (err) {
      if (!isRetry && err && err.kind === 'network') {
        return delay(600).then(function () { return sendChunk(url, token, blob, true); });
      }
      if (err && err.kind === 'network') {
        err.kind = 'attachment';
        err.retryable = true;
        err.stage = 'upload';
      }
      throw err;
    });
  }

  function uploadChunks(rec, current, total) {
    if (rec.next_chunk >= rec.chunk_count) return Promise.resolve();
    var index = rec.next_chunk;
    var start = index * rec.chunk_size;
    var end = Math.min(start + rec.chunk_size, rec.file.size);
    updateProgress(current, total, (index / rec.chunk_count) * 100);
    var url = API.uploads + '/' + encodeURIComponent(rec.upload_id) + '/chunks/' + index;
    return sendChunk(url, rec.upload_token, rec.file.slice(start, end), false).then(function () {
      rec.next_chunk = index + 1;
      updateProgress(current, total, (rec.next_chunk / rec.chunk_count) * 100);
      return uploadChunks(rec, current, total);
    });
  }

  function completeUpload(rec) {
    var url = API.uploads + '/' + encodeURIComponent(rec.upload_id) + '/complete';
    return request(url, {
      method: 'POST',
      headers: { 'X-Upload-Token': rec.upload_token, 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: '{}'
    }, 60000).then(function (res) {
      if (!res.ok) throw responseError(res, 'upload');
      rec.status = 'ready';
    });
  }

  function ensureUploaded(rec, current, total) {
    if (rec.status === 'ready' && rec.upload_id && rec.upload_token) return Promise.resolve();
    return createUploadSession(rec).then(function () {
      return uploadChunks(rec, current, total);
    }).then(function () {
      return completeUpload(rec);
    }).catch(function (err) {
      if (err && err.code === 'upload_incomplete') rec.next_chunk = 0;
      if (err && err.stage === 'upload' && (err.status === 404 || err.status === 410 || err.code === 'upload_expired' || err.code === 'checksum_mismatch')) {
        resetUploadSession(rec);
      }
      throw err;
    });
  }

  function uploadAll(files) {
    var i = 0;
    function next() {
      if (i >= files.length) return Promise.resolve();
      var file = files[i];
      var rec = getUploadRecord(file);
      var current = i + 1, total = files.length;
      return ensureUploaded(rec, current, total).then(function () {
        i++;
        return next();
      });
    }
    return next();
  }

  function collectSnapshot() {
    var countryRaw = val(el.country);
    var lvl = val(el.level);
    return {
      text: val(el.desc),
      feedback_type: val(el.type) || 'data_error',
      country: countryRaw,
      iso3: resolveCountry(countryRaw).iso3 || state.selectedIso3 || '',
      level: lvl,
      year: val(el.year),
      source_url: normalizeSource(val(el.source)),
      contact_email: val(el.contact),
      files: state.files.map(function (f) { return { name: f.name, size: f.size, type: f.type || '' }; })
    };
  }

  function submitPayload(filesSnapshot, snapshot) {
    var attachments = filesSnapshot.map(function (file) {
      var rec = getUploadRecord(file);
      return { upload_id: rec.upload_id, upload_token: rec.upload_token };
    });
    var payload = {
      feedback_type: state.types.indexOf(snapshot.feedback_type) !== -1 ? snapshot.feedback_type : 'other',
      description: snapshot.text,
      consent: true,
      attachments: attachments
    };
    if (snapshot.iso3) payload.iso3 = snapshot.iso3;
    if (snapshot.country) payload.country = snapshot.country;
    if (snapshot.level) payload.level = snapshot.level.toLowerCase();
    if (snapshot.year) payload.year = Number(snapshot.year);
    if (snapshot.source_url) payload.source_url = snapshot.source_url;
    if (snapshot.contact_email) payload.contact_email = snapshot.contact_email;

    if (!state.idempotencyKey) state.idempotencyKey = generateKey();
    if (!state.pendingToken) state.pendingToken = generateReceiptToken();
    return request(API.base, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Idempotency-Key': state.idempotencyKey,
        'X-Receipt-Token': state.pendingToken
      },
      body: JSON.stringify(payload)
    }, 90000).then(function (res) {
      if (!res.ok) throw responseError(res, 'submit');
      var j = res.json;
      if (!j || typeof j !== 'object' || !j.receipt_id) {
        throw makeErr('generic', 'bad_receipt', res.status, { retryable: true, stage: 'submit' });
      }
      return {
        receipt_id: String(j.receipt_id),
        received_at: j.received_at ? String(j.received_at) : new Date().toISOString(),
        status: j.status ? String(j.status) : 'new',
        attachments: Array.isArray(j.attachments) ? j.attachments : []
      };
    });
  }

  /* ==========================================================================
   * Result / receipt / history
   * ======================================================================== */
  function hideResult() {
    if (el.result) el.result.hidden = true;
    state.resultMode = null;
    state.resultErrorKind = '';
    state.resultTitleKey = '';
    state.resultBodyKey = '';
    state.resultBodyParams = {};
    state.resultRetryable = false;
    state.resultLoginReady = false;
  }

  function showResultFromState() {
    if (!el.result || !state.resultMode) return;
    el.result.hidden = false;
    el.result.className = 'fb-result fb-result--' + (state.resultMode === 'success' ? 'success' : 'error');
    scrollIntoView(el.result);
    focusNode(el.result);
  }

  function categoryForType(code) { return typeLabel(code); }

  function contextForSubmission(s) {
    if (!s) return '';
    return contextParts({ iso3: s.iso3 || resolveCountry(s.country || '').iso3, country: s.country, level: s.level, year: s.year, source_url: s.source_url });
  }

  function renderResult() {
    if (!el.result) return;
    if (!state.resultMode) { el.result.hidden = true; return; }
    var isSuccess = state.resultMode === 'success';

    el.result.classList.remove('fb-result--success', 'fb-result--error', 'fb-result--warn');
    el.result.classList.add(isSuccess ? 'fb-result--success' : 'fb-result--error');

    if (isSuccess && state.lastReceipt) {
      var r = state.lastReceipt;
      el.resultTitle.textContent = fbT('resSuccessTitle');
      el.resultText.textContent = fbT('resSuccessBody') + ' ' + fbT('resPrivateNote');
      el.receipt.hidden = false;
      el.receiptIdLabel.textContent = fbT('resReceiptId');
      el.receiptId.textContent = r.receipt_id || '';
      el.receiptIdRow.hidden = !r.receipt_id;
      el.receiptTimeLabel.textContent = fbT('resReceivedAt');
      el.receiptTime.textContent = formatDateTime(r.received_at);
      el.receiptCategoryLabel.textContent = fbT('resCategory');
      el.receiptCategory.textContent = categoryForType(r.feedback_type || (state.lastSubmission && state.lastSubmission.feedback_type));
      el.receiptCategoryRow.hidden = false;
      var ctxText = contextForSubmission(state.lastSubmission);
      el.receiptContextLabel.textContent = fbT('resContextLabel');
      el.receiptContext.textContent = ctxText;
      el.receiptContextRow.hidden = !ctxText;
      el.receiptFilesLabel.textContent = fbT('resFiles');
      var names = (state.lastSubmission && state.lastSubmission.files || []).map(function (f) { return f.name; });
      el.receiptFiles.textContent = names.length ? names.join(', ') : fbT('resNoFiles');
      el.receiptFilesRow.hidden = false;

      el.resultLogin.hidden = true;
      el.copyReceipt.hidden = false;
      el.copyReceipt.textContent = fbT('resCopyReceipt');
      el.downloadReceipt.hidden = false;
      el.downloadReceipt.textContent = fbT('resSaveReceipt');
      el.submitAnother.hidden = false;
      el.submitAnother.textContent = fbT('resSubmitAnother');
      el.resultRetry.hidden = true;
      return;
    }

    el.receipt.hidden = true;
    el.copyReceipt.hidden = true;
    el.downloadReceipt.hidden = true;
    el.submitAnother.hidden = true;
    var title = fbT(state.resultTitleKey || 'resErrorTitle');
    var body = '';
    if (state.resultErrorKind === 'auth' && state.resultLoginReady) {
      body = state.auth.username
        ? fbT('resReadyAfterLogin', { username: state.auth.username })
        : fbT('authSignedInUnknown');
      el.resultLogin.hidden = true;
    } else {
      body = fbT(state.resultBodyKey || 'resGenericBody', state.resultBodyParams);
      el.resultLogin.hidden = state.resultErrorKind !== 'auth';
      el.resultLogin.textContent = fbT('resLogin');
    }
    el.resultTitle.textContent = title;
    el.resultText.textContent = body;
    el.resultRetry.hidden = !state.resultRetryable;
    el.resultRetry.textContent = fbT('resRetry');
    updateLoginTargets();
  }

  function handleFailure(err) {
    err = err || makeErr('generic', 'error', 0);
    var titleKey = 'resErrorTitle', bodyKey = 'resGenericBody', params = {};
    var kind = err.kind || 'generic';

    if (kind === 'auth') {
      titleKey = 'resLoginTitle'; bodyKey = 'resLoginBody';
      state.auth.signedIn = false; state.auth.username = '';
    } else if (kind === 'rate') {
      params = { seconds: Number(err.retryAfter) || 60 }; bodyKey = 'resRateBody';
    } else if (kind === 'too_large') {
      params = { max: formatBytes(err.limit || state.limits.maxFileBytes) }; bodyKey = 'resTooLargeBody';
      state.fileIssues.push({ key: 'resTooLargeBody', params: params }); renderFileIssues(); renderErrors();
    } else if (kind === 'too_many') {
      params = { max: state.limits.maxFiles }; bodyKey = 'resTooManyBody';
      state.fileIssues.push({ key: 'resTooManyBody', params: params }); renderFileIssues(); renderErrors();
    } else if (kind === 'type') {
      bodyKey = 'resTypeBody';
      state.fileIssues.push({ key: 'resTypeBody', params: {} }); renderFileIssues(); renderErrors();
    } else if (kind === 'attachment') {
      bodyKey = 'resAttachmentBody';
    } else if (kind === 'forbidden') {
      bodyKey = 'resForbiddenBody';
    } else if (kind === 'unavailable') {
      bodyKey = 'resUnavailableBody';
    } else if (kind === 'network') {
      bodyKey = 'resNetworkBody';
    } else if (kind === 'invalid') {
      bodyKey = 'resInvalidBody';
      applyServerFieldErrors(err);
    }

    state.resultMode = 'error';
    state.resultErrorKind = kind;
    state.resultTitleKey = titleKey;
    state.resultBodyKey = bodyKey;
    state.resultBodyParams = params;
    state.resultRetryable = !!err.retryable;
    state.resultLoginReady = false;
    renderResult();
    renderAccess();
    updateLoginTargets();
    showResultFromState();
    setLive(fbT(titleKey) + '. ' + fbT(bodyKey, params));
  }

  function getHistory() {
    try {
      var raw = window.localStorage.getItem(STORAGE_RECEIPTS);
      if (!raw) return [];
      var list = JSON.parse(raw);
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }

  function saveHistory(list) {
    /* Receipt history stores metadata only; never receipt/upload tokens, contact_email or attachment bytes/names. */
    try { window.localStorage.setItem(STORAGE_RECEIPTS, JSON.stringify(list.slice(0, 50))); } catch (e) { /* ignore */ }
  }

  function addHistoryRecord(result, snapshot) {
    var list = getHistory();
    list.unshift({
      receipt_id: result.receipt_id,
      received_at: result.received_at,
      status: result.status,
      feedback_type: snapshot.feedback_type,
      country: snapshot.country,
      iso3: snapshot.iso3,
      level: snapshot.level,
      year: snapshot.year,
      source_url: snapshot.source_url,
      files: (snapshot.files || []).length,
      saved_at: new Date().toISOString()
    });
    saveHistory(list);
  }

  function renderHistory() {
    if (!el.historyList) return;
    var list = getHistory();
    if (el.historyCount) el.historyCount.textContent = String(list.length);
    clearNode(el.historyList);
    if (el.historyEmpty) el.historyEmpty.hidden = list.length > 0;
    list.forEach(function (rec) {
      if (!rec || typeof rec !== 'object') return;
      var li = mk('li', 'fb-hist');
      var head = mk('div', 'fb-hist__head');
      head.appendChild(mk('span', 'fb-hist__title', rec.receipt_id || '—'));
      head.appendChild(mk('span', 'fb-hist__time', formatDateTime(rec.received_at || rec.saved_at)));
      li.appendChild(head);
      var metaBits = [];
      if (rec.feedback_type) metaBits.push(typeLabel(rec.feedback_type));
      var ctx = contextParts({ iso3: rec.iso3, country: rec.country, level: rec.level, year: rec.year, source_url: rec.source_url });
      if (ctx) metaBits.push(ctx);
      var fileCount = typeof rec.files === 'number' ? rec.files : (Array.isArray(rec.files) ? rec.files.length : 0);
      if (fileCount) metaBits.push(fbT('resFiles') + ': ' + fileCount);
      li.appendChild(mk('p', 'fb-hist__meta', metaBits.join(' · ')));
      el.historyList.appendChild(li);
    });
  }

  function handleSuccess(result) {
    var snapshot = collectSnapshot();
    snapshot.feedback_type = state.types.indexOf(snapshot.feedback_type) !== -1 ? snapshot.feedback_type : 'other';
    state.lastSubmission = snapshot;
    state.lastReceipt = {
      receipt_id: result.receipt_id,
      received_at: result.received_at,
      status: result.status,
      feedback_type: snapshot.feedback_type
    };
    state.receiptToken = state.pendingToken || '';
    state.resultMode = 'success';
    state.resultErrorKind = '';
    state.resultLoginReady = false;
    state.resultRetryable = false;

    addHistoryRecord(result, snapshot);
    clearUploadCache();
    clearPendingAttempt();
    state.files = [];
    if (el.filesInput) el.filesInput.value = '';
    if (el.desc) el.desc.value = '';
    if (el.contact) el.contact.value = '';
    if (el.consent) el.consent.checked = false;
    state.fileIssues = [];
    state.errors = [];

    saveDraftSoon();
    renderFiles();
    updateTextMode();
    updateCounter();
    renderFileIssues();
    renderErrors();
    updateLoginTargets();
    renderHistory();
    renderResult();
    showResultFromState();
    setLive(fbT('resSuccessTitle'));
    refreshDynamicUi();
  }

  function buildPrivateReceipt() {
    var r = state.lastReceipt, s = state.lastSubmission;
    if (!r || !s) return null;
    var sub = {
      feedback_type: s.feedback_type,
      description: s.text,
      attachments: (s.files || []).map(function (f) {
        var out = { filename: f.name, size_bytes: f.size };
        if (f.type) out.content_type = f.type;
        return out;
      })
    };
    if (s.iso3) sub.iso3 = s.iso3;
    if (s.country) sub.country = s.country;
    if (s.level) sub.level = s.level;
    if (s.year) sub.year = Number(s.year);
    if (s.source_url) sub.source_url = s.source_url;
    /* contact_email stays out of the user-saved receipt; reviewer data remains server-side. */
    return {
      receipt_id: r.receipt_id,
      receipt_token: state.receiptToken || '',
      received_at: r.received_at,
      status: r.status,
      submission: sub
    };
  }

  function copyReceiptText() {
    var r = state.lastReceipt, s = state.lastSubmission;
    if (!r) return '';
    var lines = [
      fbT('resReceiptId') + ': ' + (r.receipt_id || ''),
      fbT('resReceivedAt') + ': ' + formatDateTime(r.received_at),
      fbT('resCategory') + ': ' + categoryForType(r.feedback_type || (s && s.feedback_type))
    ];
    var ctx = contextForSubmission(s);
    if (ctx) lines.push(fbT('resContextLabel') + ': ' + ctx);
    var names = (s && s.files || []).map(function (f) { return f.name; });
    lines.push(fbT('resFiles') + ': ' + (names.length ? names.join(', ') : fbT('resNoFiles')));
    return lines.join('\n');
  }

  function copyText(text) {
    if (!text) return Promise.reject(new Error('empty'));
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    } catch (e) { /* fallback */ }
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) resolve(); else reject(new Error('copy failed'));
      } catch (e) { reject(e); }
    });
  }

  function downloadBlob(filename, text, mime) {
    try {
      var blob = new Blob([text], { type: mime || 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      window.setTimeout(function () {
        try { document.body.removeChild(a); } catch (e) { /* ignore */ }
        try { URL.revokeObjectURL(url); } catch (e2) { /* ignore */ }
      }, 1500);
    } catch (e) { /* download unsupported */ }
  }

  function safeFilenamePart(s) {
    return String(s || '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'receipt';
  }

  function downloadPrivateReceipt() {
    var data = buildPrivateReceipt();
    if (!data) return;
    downloadBlob('gtamap-receipt-' + safeFilenamePart(data.receipt_id) + '.json', JSON.stringify(data, null, 2));
    setLive(fbT('resPrivateNote'));
  }

  function exportHistory() {
    var list = getHistory();
    downloadBlob('gtamap-receipts-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.json', JSON.stringify(list, null, 2));
  }

  function handleReset() {
    if (state.submitting) return;
    var defaultType = state.types.indexOf('data_error') !== -1 ? 'data_error' : (state.types[0] || 'other');
    var hasContent = !!(val(el.desc) || state.files.length || val(el.country) || val(el.year) || val(el.source) || val(el.contact) || val(el.level) || val(el.type) !== defaultType || el.consent.checked);
    if (hasContent && !window.confirm(fbT('resetConfirm'))) return;
    cancelDraftTimer();
    clearUrlContextParams();
    clearUploadCache();
    clearReceiptMemory();
    clearPendingAttempt();
    state.files = [];
    state.uploadProgress = null;
    if (el.filesInput) el.filesInput.value = '';
    if (el.drop) el.drop.classList.remove('is-dragover');
    if (el.errorFiles) { el.errorFiles.hidden = true; el.errorFiles.textContent = ''; }
    el.desc.value = '';
    el.country.value = '';
    el.level.value = '';
    el.year.value = '';
    el.source.value = '';
    el.contact.value = '';
    el.consent.checked = false;
    el.type.value = defaultType;
    if (el.type.value !== defaultType && el.type.options.length) el.type.selectedIndex = 0;
    state.selectedIso3 = '';
    state.urlContext = null;
    state.draftRestored = false;
    clearPendingAttempt();
    state.errors = [];
    state.fileIssues = [];
    hideResult();
    clearDraftStorage();
    closeCountryMenu();
    renderContextNote();
    renderDraftNote();
    renderCountryMatch();
    renderFileIssues();
    renderFiles();
    updateTextMode();
    updateCounter();
    renderErrors();
    renderProgress();
    renderAccess();
    updateLoginTargets();
    setLive(fbT('toastFormCleared'));
  }

  /* ==========================================================================
   * Submission lifecycle
   * ======================================================================== */
  function renderSubmitButton() {
    if (!el.submit) return;
    el.submit.disabled = state.submitting;
    el.submit.textContent = fbT(state.submitting ? 'submitting' : 'submit');
    if (el.chooseFiles) el.chooseFiles.disabled = state.submitting;
    if (el.reset) el.reset.disabled = state.submitting;
    if (el.filesInput) el.filesInput.disabled = state.submitting;
    if (el.form) el.form.setAttribute('aria-busy', state.submitting ? 'true' : 'false');
    renderFiles();
  }

  function renderProgress() {
    if (!el.progress) return;
    if (!state.submitting) { el.progress.hidden = true; el.progress.textContent = ''; return; }
    el.progress.hidden = false;
    if (state.uploadProgress && state.uploadProgress.total > 0) {
      el.progress.textContent = fbT('uploading', state.uploadProgress);
    } else {
      el.progress.textContent = fbT('submitting');
    }
  }

  function handleSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (state.submitting) return;
    if (!validate()) return;
    /* Timeout/network failure keeps the same key + receipt token; any field/file edit clears both. */
    var isRetry = !!(state.idempotencyKey && state.pendingToken);
    if (!isRetry) {
      state.idempotencyKey = generateKey();
      state.pendingToken = generateReceiptToken();
      clearReceiptMemory();
    }
    hideResult();
    state.submitting = true;
    state.uploadProgress = null;
    state.errors = [];
    state.fileIssues = [];
    renderErrors();
    renderSubmitButton();
    renderProgress();
    renderFileIssues();

    var snapshot = collectSnapshot();
    var filesSnapshot = state.files.slice();

    uploadAll(filesSnapshot).then(function () {
      state.uploadProgress = null;
      renderProgress();
      return submitPayload(filesSnapshot, snapshot);
    }).then(function (result) {
      handleSuccess(result);
    }, function (err) {
      handleFailure(err);
    }).then(function () {
      state.submitting = false;
      state.uploadProgress = null;
      renderSubmitButton();
      renderProgress();
      updateLoginTargets();
    });
  }

  /* ==========================================================================
   * Events & init
   * ======================================================================== */
  function cacheDom() {
    el.result = $('fb-result');
    el.resultTitle = $('fb-result-title');
    el.resultText = $('fb-result-text');
    el.receipt = $('fb-receipt');
    el.receiptIdRow = $('fb-receipt-id-row');
    el.receiptIdLabel = $('fb-receipt-id-label');
    el.receiptId = $('fb-receipt-id');
    el.receiptTimeLabel = $('fb-receipt-time-label');
    el.receiptTime = $('fb-receipt-time');
    el.receiptCategoryRow = $('fb-receipt-category-row');
    el.receiptCategoryLabel = $('fb-receipt-category-label');
    el.receiptCategory = $('fb-receipt-category');
    el.receiptContextRow = $('fb-receipt-context-row');
    el.receiptContextLabel = $('fb-receipt-context-label');
    el.receiptContext = $('fb-receipt-context');
    el.receiptFilesRow = $('fb-receipt-files-row');
    el.receiptFilesLabel = $('fb-receipt-files-label');
    el.receiptFiles = $('fb-receipt-files');
    el.resultLogin = $('fb-result-login');
    el.copyReceipt = $('fb-copy-receipt');
    el.downloadReceipt = $('fb-download-receipt');
    el.submitAnother = $('fb-submit-another');
    el.resultRetry = $('fb-result-retry');
    el.live = $('fb-live');

    el.form = $('feedback-form');
    el.access = $('fb-access');
    el.accessCopy = $('fb-access-copy');
    el.accessTitle = $('fb-access-title');
    el.accessDesc = $('fb-access-desc');
    el.loginLink = $('fb-login-link');
    el.authRetry = $('fb-auth-retry');
    el.contextNote = $('fb-context-note');
    el.draftNote = $('fb-draft-note');
    el.errorSummary = $('fb-error-summary');
    el.errorSummaryList = $('fb-error-summary-list');

    el.filesFieldset = $('fb-files-fieldset');
    el.fileHint = $('fb-file-hint');
    el.drop = $('fb-drop');
    el.fileTypes = $('fb-file-types');
    el.chooseFiles = $('fb-choose-files');
    el.filesInput = $('fb-files');
    el.fileLimits = $('fb-file-limits');
    el.fileIssues = $('fb-file-issues');
    el.fileList = $('fb-file-list');
    el.errorFiles = $('fb-error-files');

    el.desc = $('fb-desc');
    el.descCount = $('fb-desc-count');
    el.errorDesc = $('fb-error-desc');
    el.textOptional = $('fb-text-optional');

    el.type = $('fb-type');
    el.country = $('fb-country');
    el.countryMenu = $('fb-country-menu');
    el.countryMatch = $('fb-country-match');
    el.errorCountry = $('fb-error-country');
    el.level = $('fb-level');
    el.year = $('fb-year');
    el.errorYear = $('fb-error-year');
    el.source = $('fb-source');
    el.errorSource = $('fb-error-source');
    el.contact = $('fb-contact');
    el.errorContact = $('fb-error-contact');
    el.consent = $('fb-consent');
    el.errorConsent = $('fb-error-consent');

    el.submit = $('fb-submit');
    el.reset = $('fb-reset');
    el.progress = $('fb-progress');

    el.historyPanel = $('fb-history-panel');
    el.historyCount = $('fb-history-count');
    el.historyExport = $('fb-history-export');
    el.historyClear = $('fb-history-clear');
    el.historyList = $('fb-history-list');
    el.historyEmpty = $('fb-history-empty');
    el.toast = $('fb-toast');
  }

  function onFormEdited() {
    if (state.submitting) return;
    clearPendingAttempt();
    saveDraftSoon();
  }

  function hasFilesInTransfer(dt) {
    if (!dt) return false;
    if (dt.files && dt.files.length) return true;
    if (!dt.types) return false;
    for (var i = 0; i < dt.types.length; i++) {
      if (dt.types[i] === 'Files') return true;
    }
    return false;
  }

  function bindEvents() {
    if (el.form) el.form.addEventListener('submit', handleSubmit);
    if (el.reset) el.reset.addEventListener('click', handleReset);
    if (el.authRetry) el.authRetry.addEventListener('click', function () { loadStatus(true); });

    if (el.chooseFiles) el.chooseFiles.addEventListener('click', function (e) {
      e.stopPropagation();
      if (state.submitting) return;
      el.filesInput.click();
    });
    if (el.drop) {
      el.drop.addEventListener('click', function (e) {
        if (state.submitting) return;
        if (e.target === el.chooseFiles || (el.chooseFiles && el.chooseFiles.contains(e.target))) return;
        if (e.target === el.filesInput) return;
        el.filesInput.click();
      });
      el.drop.addEventListener('dragenter', function (e) {
        if (hasFilesInTransfer(e.dataTransfer)) { e.preventDefault(); el.drop.classList.add('is-dragover'); }
      });
      el.drop.addEventListener('dragover', function (e) {
        if (hasFilesInTransfer(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; el.drop.classList.add('is-dragover'); }
      });
      el.drop.addEventListener('dragleave', function (e) {
        if (!e.relatedTarget || !el.drop.contains(e.relatedTarget)) el.drop.classList.remove('is-dragover');
      });
      el.drop.addEventListener('drop', function (e) {
        if (!hasFilesInTransfer(e.dataTransfer)) return;
        e.preventDefault();
        e.stopPropagation();
        el.drop.classList.remove('is-dragover');
        if (!state.submitting && e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
      });
    }
    if (el.filesInput) el.filesInput.addEventListener('change', function () {
      addFiles(el.filesInput.files);
      el.filesInput.value = '';
    });
    if (el.fileList) el.fileList.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('.fb-file__remove') : null;
      if (!btn || !el.fileList.contains(btn)) return;
      var idx = Number(btn.getAttribute('data-index'));
      if (!isNaN(idx)) removeFile(idx);
    });

    if (el.desc) {
      el.desc.addEventListener('input', function () {
        updateCounter();
        clearFieldError('fb-desc');
        onFormEdited();
      });
      el.desc.addEventListener('change', function () {
        updateCounter();
        clearFieldError('fb-desc');
        onFormEdited();
      });
    }
    if (el.type) el.type.addEventListener('change', onFormEdited);
    if (el.level) el.level.addEventListener('change', onFormEdited);
    if (el.year) {
      el.year.addEventListener('input', function () { clearFieldError('fb-year'); onFormEdited(); });
      el.year.addEventListener('change', function () { clearFieldError('fb-year'); onFormEdited(); });
    }
    if (el.source) {
      el.source.addEventListener('input', function () { clearFieldError('fb-source'); onFormEdited(); });
      el.source.addEventListener('change', function () { clearFieldError('fb-source'); onFormEdited(); });
    }
    if (el.contact) {
      el.contact.addEventListener('input', function () { clearFieldError('fb-contact'); onFormEdited(); });
      el.contact.addEventListener('change', function () { clearFieldError('fb-contact'); onFormEdited(); });
    }
    if (el.consent) el.consent.addEventListener('change', function () { clearFieldError('fb-consent'); onFormEdited(); });

    if (el.country) {
      el.country.addEventListener('input', function () {
        state.selectedIso3 = resolveCountry(val(el.country)).iso3;
        state.activeCountryIndex = 0;
        clearFieldError('fb-country');
        renderCountryMatch();
        renderCountryMenu();
        onFormEdited();
      });
      el.country.addEventListener('change', function () {
        state.selectedIso3 = resolveCountry(val(el.country)).iso3;
        clearFieldError('fb-country');
        renderCountryMatch();
        closeCountryMenu();
        onFormEdited();
      });
      el.country.addEventListener('focus', function () {
        state.activeCountryIndex = -1;
        renderCountryMenu();
      });
      el.country.addEventListener('keydown', handleCountryKey);
      el.country.addEventListener('blur', function () {
        window.setTimeout(function () {
          if (!el.countryMenu || !el.countryMenu.contains(document.activeElement)) closeCountryMenu();
        }, 120);
      });
    }
    if (el.countryMenu) {
      el.countryMenu.addEventListener('mousedown', function (e) { e.preventDefault(); });
      el.countryMenu.addEventListener('click', function (e) {
        var li = e.target && e.target.closest ? e.target.closest('[role="option"]') : null;
        if (!li) return;
        selectCountry(li.getAttribute('data-iso'));
      });
    }
    document.addEventListener('click', function (e) {
      if (!el.countryMenu || el.countryMenu.hidden) return;
      if (el.country && el.country.contains(e.target)) return;
      if (el.countryMenu.contains(e.target)) return;
      closeCountryMenu();
    });

    var transferGuard = function (e) {
      if (!hasFilesInTransfer(e.dataTransfer)) return;
      e.preventDefault();
    };
    window.addEventListener('dragover', transferGuard);
    window.addEventListener('drop', transferGuard);

    if (el.copyReceipt) el.copyReceipt.addEventListener('click', function () {
      var text = copyReceiptText();
      copyText(text).then(function () {
        toast(fbT('toastCopied'));
        setLive(fbT('toastCopied'));
      }, function () {
        toast(fbT('toastCopyFailed'));
        setLive(fbT('toastCopyFailed'));
      });
    });
    if (el.downloadReceipt) el.downloadReceipt.addEventListener('click', downloadPrivateReceipt);
    if (el.submitAnother) el.submitAnother.addEventListener('click', function () {
      hideResult();
      clearReceiptMemory();
      clearPendingAttempt();
      if (el.form) scrollIntoView(el.form);
      if (state.files.length) focusNode(el.chooseFiles);
      else focusNode(el.desc);
    });
    if (el.resultRetry) el.resultRetry.addEventListener('click', function () {
      if (state.submitting) return;
      hideResult();
      handleSubmit(null);
    });
    if (el.historyExport) el.historyExport.addEventListener('click', exportHistory);
    if (el.historyClear) el.historyClear.addEventListener('click', function () {
      if (!window.confirm(fbT('historyClearConfirm'))) return;
      try { window.localStorage.removeItem(STORAGE_RECEIPTS); } catch (e) { /* ignore */ }
      renderHistory();
      toast(fbT('toastHistoryCleared'));
      setLive(fbT('toastHistoryCleared'));
    });

    if (el.loginLink) el.loginLink.addEventListener('click', saveDraftNow);
    if (el.resultLogin) el.resultLogin.addEventListener('click', saveDraftNow);

    document.addEventListener('gtamap:langchange', handleLangChange);
    window.addEventListener('focus', maybeRefreshAuth);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') maybeRefreshAuth();
    });
    window.addEventListener('pagehide', function () { saveDraftNow(); });
    window.addEventListener('beforeunload', function () { saveDraftNow(); });
  }

  function init() {
    cacheDom();
    state.lang = currentLang();
    state.ready = true;
    bindEvents();
    restorePrefill();
    renderI18n();
    renderHistory();
    updateLoginTargets();
    loadCountries();
    loadStatus(false);
    saveDraftSoon();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
