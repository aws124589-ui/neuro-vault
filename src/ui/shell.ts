/**
 * 介面外殼的固定結構。各區塊的行為由對應的 ui/ 模組負責，這裡只放 HTML。
 * 元素 id 沿用舊版（單檔 HTML 的原型）。
 */
const BRAND_MARK = `
<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4">
  <circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/>
  <circle cx="4" cy="5" r="1.6"/><circle cx="20" cy="6" r="1.6"/>
  <circle cx="5" cy="19" r="1.6"/><circle cx="19" cy="18" r="1.6"/>
  <path d="M12 12 L4 5 M12 12 L20 6 M12 12 L5 19 M12 12 L19 18"/>
</svg>`;

const SHELL = `
<div id="sweep" aria-hidden="true"></div>
<canvas id="net"></canvas>
<div class="scanlines" aria-hidden="true"></div>
<div class="scanbar" aria-hidden="true"></div>
<div class="vignette" aria-hidden="true"></div>

<header class="hud">
  <div class="brand">
    <div class="brand-mark" aria-hidden="true">${BRAND_MARK}</div>
    <div>
      <h1>NEURO<em>//</em>VAULT</h1>
      <p data-i18n="hud.subtitle"></p>
    </div>
  </div>
  <div class="stats">
    <div id="coordBox" class="stat coord" data-i18n-title="hud.coord.title"><b id="coordXY">—</b><span id="coordSub">CURSOR</span></div>
    <div class="stat"><b id="statNodes">00</b><span>NODES</span></div>
    <div class="stat"><b id="statLinks">00</b><span>LINKS</span></div>
    <div class="stat"><b class="ok">●</b><span>SYNC·LOCAL</span></div>
    <div id="hudAiOff" class="stat ai-off-stat" data-i18n-title="ai.off.hud"><b>🚫</b><span>AI·OFF</span></div>
    <div class="stat"><b id="clock">00:00:00</b><span>LOCAL</span></div>
  </div>
</header>

<nav id="tabs" class="tabs"></nav>
<div id="tabMenu" class="pop"></div>
<div id="searchBox" class="pop">
  <input id="searchInput" type="text" autocomplete="off" spellcheck="false" data-i18n-ph="search.ph">
  <div id="searchRes"></div>
  <div class="sr-foot" data-i18n="search.foot"></div>
</div>

<div class="toolbar">
  <button id="btnSettings" class="tbtn" type="button" data-i18n-title="tb.settings">⚙<span class="lb" data-i18n="tb.settings"></span></button>
  <button id="btnAssist" class="tbtn as-btn" type="button" data-i18n-title="tb.assist.title"><i class="as-mark" aria-hidden="true">${BRAND_MARK}</i><span class="lb" data-i18n="tb.assist"></span></button>
  <button id="btnFold" class="tbtn tb-fold" type="button" data-i18n-title="tb.fold.title">‹</button>
  <div class="tgroup">
    <button id="btnSearch" class="tbtn" type="button" data-i18n-title="tb.search.title">🔍<span class="lb" data-i18n="tb.search"></span></button>
    <button id="btnQa" class="tbtn" type="button" data-i18n-title="tb.qa.title">💬<span class="lb" data-i18n="tb.qa"></span></button>
    <button id="btnChat" class="tbtn" type="button" data-i18n-title="tb.chat.title">🗨<span class="lb" data-i18n="tb.chat"></span></button>
    <button id="btnOverview" class="tbtn" type="button" data-i18n-title="tb.overview.title">📋<span class="lb" data-i18n="tb.overview"></span></button>
  </div>
  <button id="btnAdd" class="tbtn primary" type="button" data-i18n="tb.add"></button>
  <div class="modes">
    <button class="tbtn mode on" data-mode="view" type="button" data-i18n-title="mode.view.title">◉ <span data-i18n="mode.view"></span></button>
    <button class="tbtn mode" data-mode="edit" type="button" data-i18n-title="mode.edit.title">✎ <span data-i18n="mode.edit"></span></button>
    <button class="tbtn mode" data-mode="link" type="button" data-i18n-title="mode.link.title">⌁ <span data-i18n="mode.link"></span></button>
    <button class="tbtn mode" data-mode="activate" type="button" data-i18n-title="mode.activate.title">⚡ <span data-i18n="mode.activate"></span></button>
  </div>
  <div class="tgroup">
    <button id="btnUndo" class="tbtn" type="button" data-i18n-title="tb.undo.title">↶</button>
    <button id="btnRedo" class="tbtn" type="button" data-i18n-title="tb.redo.title">↷</button>
  </div>
  <button id="btnZoom" class="tbtn" type="button" data-i18n-title="tb.zoom.title">100%</button>
  <button id="btnFilter" class="tbtn" type="button" data-i18n-title="tb.filter.title">⛃<span class="lb" data-i18n="tb.filter"></span></button>
  <div id="quickBar" class="quick-bar"></div>
  <button id="btnMore" class="tbtn" type="button" data-i18n-title="tb.more.title">⋯<span class="lb" data-i18n="tb.more"></span></button>
</div>
<div id="popMenu" class="pop pop-menu"></div>

<div id="modeBar"></div>
<div id="pickBar"></div>
<button id="bpBtn" type="button" data-i18n-title="bp.btn.title"></button>
<div id="bpBox"></div>
<div id="filterBox"></div>
<div id="zoneMenu"></div>

<div id="asBox" class="pop">
  <div class="qa-head"><span class="as-title"><i class="as-mark" aria-hidden="true">${BRAND_MARK}</i><span data-i18n="as.head"></span></span><span class="as-tools"><button id="asClear" type="button" class="as-clear" data-i18n="as.clear" data-i18n-title="as.clear.title"></button><button id="asClose" type="button" class="xbtn">✕</button></span></div>
  <div id="asOut"></div>
  <div class="as-ask"><textarea id="asInput" rows="2" data-i18n-ph="as.ph"></textarea><button id="asSend" type="button" data-i18n="as.send"></button></div>
</div>

<div id="qaBox" class="pop">
  <div class="qa-top">
  <div class="qa-head"><span data-i18n="qa.head"></span><label class="qa-live" data-i18n-title="qa.live.title"><input id="qaLive" type="checkbox" checked> <span data-i18n="qa.live"></span></label><button id="qaLevel" type="button" class="ch-level qa-level"></button><button id="qaClose" type="button" class="xbtn">✕</button></div>
  <div class="qa-ask"><input id="qaInput" type="text" autocomplete="off" data-i18n-ph="qa.ph"><button id="qaAsk" type="button" data-i18n="common.ask"></button></div>
  <div id="qaScope" class="qa-scope"></div>
  </div>
  <div id="qaOut"></div>
  <div id="qaDrafts" class="qa-drafts"></div>
</div>
<div class="hint">
  <div class="hint-lines" aria-hidden="true">
    <div data-i18n-html="hint.1" style="--i:0"></div>
    <div data-i18n-html="hint.2" style="--i:1"></div>
    <div data-i18n-html="hint.3" style="--i:2"></div>
    <div data-i18n-html="hint.4" style="--i:3"></div>
    <div data-i18n-html="hint.5" style="--i:4"></div>
    <div data-i18n-html="hint.6" style="--i:5"></div>
    <div data-i18n-html="hint.7" style="--i:6"></div>
  </div>
  <button id="btnHint" class="hint-fold" type="button"></button>
</div>

<div id="empty" class="empty" aria-hidden="true">
  <div class="empty-icon">◈</div>
  <div class="empty-title" data-i18n="empty.title"></div>
  <div class="empty-sub" data-i18n="empty.sub"></div>
</div>

<aside id="panel">
  <div class="corners" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
  <div class="panel-inner">
    <div class="panel-head">
      <div class="panel-idbox">
        <span class="panel-tag">NODE</span>
        <span id="panelId">—</span>
      </div>
      <div class="ph-btns">
        <button id="btnBackIndex" class="xbtn back-btn" type="button" data-i18n-title="panel.back.title" data-i18n="panel.back"></button>
        <button id="btnCollapse" class="xbtn" type="button" data-i18n-title="panel.collapse.title">⟩</button>
      </div>
    </div>
    <div id="noSel" class="nosel"></div>
    <div id="pvGrip" class="pv-grip" data-i18n-title="panel.pvGrip.title"></div>
    <div id="selBox">
      <label class="field-label" for="noteTitle" data-i18n="panel.title"></label>
      <input id="noteTitle" type="text" autocomplete="off" maxlength="200" data-i18n-ph="panel.title.ph">
      <div id="colorRow"><span class="field-label" data-i18n="panel.color"></span><div class="cswatch"></div><label class="csw-custom" data-i18n-title="panel.color.custom"><input type="color" id="colorCustom"></label></div>
      <div id="statusRow"><span class="field-label" data-i18n="panel.status"></span><div class="st-opts"></div></div>
      <div class="body-head">
        <label class="field-label" for="noteBody" data-i18n="panel.body"></label>
        <button id="btnCopyBody" type="button" class="mini-btn" data-i18n-title="panel.copy.title" data-i18n="panel.copy"></button>
      </div>
      <textarea id="noteBody" data-i18n-ph="panel.body.ph"></textarea>
      <div id="bodyView"></div>
      <div id="mentions"></div>
      <div id="aiZone">
        <div class="az-head"><span>✨ AI</span><span id="azRef" class="ab-ref"></span></div>
        <div id="azTabs" class="az-tabs"></div>
        <div id="aiBodyPane" class="az-pane"><div id="aiBodyBox"></div><div id="aiBoostBox" class="bo-box"></div></div>
        <div id="aiAskBox" class="az-pane">
          <div class="aa-ask"><input id="aiAskInput" type="text" autocomplete="off" data-i18n-ph="ai.ask.ph"><button id="aiAskBtn" type="button" data-i18n="common.ask"></button></div>
          <div id="aiAskOut"></div>
        </div>
        <div id="aiBox" class="az-pane"></div>
      </div>
      <div id="chatPathBar"></div>
      <div id="citeBox"><label class="field-label docs-label" data-i18n="panel.sources"></label><div id="citeList"></div></div>
      <label class="field-label docs-label" data-i18n="panel.docs"></label>
      <div id="docList"></div>
      <div id="docAdd">
        <input id="docInput" type="text" autocomplete="off" data-i18n-ph="panel.doc.ph">
        <button id="btnDocAdd" type="button" data-i18n-title="panel.doc.add.title">＋</button>
      </div>
      <div class="panel-meta">
        <div><span data-i18n="panel.created"></span><b id="metaCreated">—</b></div>
        <div><span data-i18n="panel.links"></span><b id="metaLinks">0</b></div>
      </div>
      <div class="panel-actions">
        <button id="btnEditThis" type="button"></button>
        <button id="btnPin" type="button"></button>
        <button id="btnActive" type="button" data-i18n-title="panel.activate.title"></button>
        <button id="btnLinkFrom" type="button" data-i18n="panel.linkFrom"></button>
        <button id="btnKb" type="button"></button>
        <button id="btnDelete" type="button" data-i18n="panel.delete"></button>
      </div>
    </div>
    <div class="index-head">
      <span class="field-label" data-i18n="index.head"></span>
      <div class="sort-btns">
        <button type="button" data-sort="deg" class="on"></button><button type="button" data-sort="id"></button><button type="button" data-sort="az"></button>
      </div>
    </div>
    <div id="index"></div>
  </div>
</aside>
<button id="btnExpand" class="tbtn expand-btn" type="button" data-i18n-title="panel.expand.title" data-i18n="panel.expand"></button>

<div id="lockScreen">
  <svg width="54" height="54" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.5" r="1.3" fill="currentColor"/></svg>
  <div id="lockName" class="ls-title"></div>
  <div class="ls-sub" data-i18n="lockscreen.sub"></div>
  <button id="btnUnlock" type="button" data-i18n="lockscreen.unlock"></button>
</div>

<div id="pwDlg">
  <div class="pin-box">
    <div id="pwTitle" class="pin-title"></div>
    <div id="pwSub" class="pin-sub"></div>
    <div id="pwDisp" class="pin-disp"></div>
    <input id="pwText" type="password" maxlength="128" autocomplete="off" spellcheck="false" data-i18n-ph="pw.ph">
    <div id="pwErr" class="pin-err"></div>
    <div class="pin-pad">
      <button type="button" data-k="1">1</button><button type="button" data-k="2">2</button><button type="button" data-k="3">3</button>
      <button type="button" data-k="4">4</button><button type="button" data-k="5">5</button><button type="button" data-k="6">6</button>
      <button type="button" data-k="7">7</button><button type="button" data-k="8">8</button><button type="button" data-k="9">9</button>
      <button type="button" data-k="clear" class="fn" data-i18n="pw.clear"></button><button type="button" data-k="0">0</button><button type="button" data-k="back" class="fn">⌫</button>
    </div>
    <div class="pin-act"><button id="pwCancel" type="button" data-i18n="common.cancel"></button><button id="pwOk" type="button" data-i18n="common.ok"></button></div>
  </div>
</div>

<div id="setDlg">
  <div class="st-box">
    <div class="ov-head"><span>⚙ <span data-i18n="set.title"></span></span><span class="sp"></span><button id="setClose" type="button" class="xbtn" data-i18n-title="set.close">✕</button></div>
    <div class="st-main">
      <nav id="setNav" class="st-nav"></nav>
      <div id="setPane" class="st-pane"></div>
    </div>
  </div>
</div>
<!-- 設定頁各分類的內容（登記時移進設定頁） -->
<div hidden><div id="aiBody" hidden></div><div id="lmBody" hidden></div><div id="qbBody" hidden></div></div>

<div id="docDlg">
  <div class="imp-box">
    <div class="imp-head"><span id="docTitle"></span><button id="docClose" type="button" class="xbtn">✕</button></div>
    <div id="docBody"></div>
    <div class="imp-foot"><span class="sp"></span><button id="docCancel" type="button"></button><button id="docOk" type="button" data-i18n="doc.create"></button></div>
  </div>
</div>

<div id="tourBox"><div id="tourSpot"></div><div id="tourCard"></div></div>

<div id="tmgDlg">
  <div class="ov-box tmg-box">
    <div class="ov-head"><span data-i18n="tmg.title"></span><span id="tmgCount" class="ov-count"></span><span class="sp"></span><button id="tmgClose" type="button" class="xbtn" data-i18n-title="common.closeEsc">✕</button></div>
    <div class="ov-tools"><input id="tmgFilter" type="text" autocomplete="off" spellcheck="false" data-i18n-ph="tmg.filter.ph"></div>
    <div id="tmgBulk" class="ov-bulk">
      <span id="tmgPicked"></span><span class="sp"></span>
      <button type="button" data-bulk="merge" data-i18n="tmg.b.merge" data-i18n-title="tmg.b.merge.title"></button><button type="button" data-bulk="dup" data-i18n="tmg.b.dup"></button><button type="button" data-bulk="front" data-i18n="tmg.b.front"></button><button type="button" data-bulk="auth" data-i18n="tmg.b.auth"></button><button type="button" data-bulk="unauth" data-i18n="tmg.b.unauth"></button><button type="button" data-bulk="protect" data-i18n="tmg.b.protect"></button><button type="button" data-bulk="unprotect" data-i18n="tmg.b.unprotect"></button><button type="button" data-bulk="del" class="danger" data-i18n="tab.del"></button><button type="button" data-bulk="none" data-i18n="ov.clearPick"></button>
    </div>
    <div id="tmgList"></div>
  </div>
</div>

<div id="tmmDlg">
  <div class="imp-box tmm-box">
    <div class="imp-head"><span data-i18n="tmm.title"></span><button id="tmmClose" type="button" class="xbtn">✕</button></div>
    <div class="tmm-body">
      <div id="tmmTabs" class="tmm-tabs"></div>
      <div id="tmmForm">
        <label class="tmm-field"><span data-i18n="tmm.name"></span><input id="tmmName" type="text" autocomplete="off" maxlength="24"></label>
        <label class="cim-org"><input id="tmmDedupe" type="checkbox" checked><span data-i18n="tmm.dedupe"></span></label>
        <div class="imp-note" data-i18n="tmm.dedupe.tip"></div>
        <div class="tmm-field"><span data-i18n="tmm.layout"></span><div id="tmmLayout" class="tmm-lay"></div></div>
        <div class="imp-note" data-i18n="tmm.keepOrig"></div>
      </div>
      <div id="tmmProg" hidden><div class="imp-prog"><i id="tmmBar"></i></div><div id="tmmStep" class="imp-step"></div><div id="tmmLog" class="imp-log"></div></div>
    </div>
    <div class="imp-foot"><span class="sp"></span><button id="tmmCancel" type="button" data-i18n="common.cancel"></button><button id="tmmOk" type="button" class="primary"></button></div>
  </div>
</div>

<div id="libDlg">
  <div class="ov-box lib-box">
    <div class="ov-head"><span data-i18n="lib.title"></span><span id="libCount" class="ov-count"></span><span class="sp"></span><button id="libClose" type="button" class="xbtn" data-i18n-title="common.closeEsc">✕</button></div>
    <div class="lib-body">
      <nav id="libNav" class="lib-nav"></nav>
      <div class="lib-main">
        <div id="libTools" class="ov-tools"><input id="libFilter" type="text" autocomplete="off" spellcheck="false" data-i18n-ph="lib.filter.ph"><select id="libTab" class="lib-sel"></select><label id="libMissWrap" class="lib-miss" hidden><input id="libMiss" type="checkbox"><span id="libMissText"></span></label></div>
        <div id="libBulk" class="ov-bulk">
          <span id="libPicked"></span><span class="sp"></span>
          <button type="button" data-bulk="del" class="danger" data-i18n="tab.del"></button><button type="button" data-bulk="none" data-i18n="ov.clearPick"></button>
        </div>
        <div id="libList"></div>
        <div id="libPage" hidden></div>
      </div>
    </div>
  </div>
</div>

<div id="cvDlg">
  <div class="ov-box cv-box">
    <div class="ov-head"><span>💬</span><span id="cvTitle" class="cv-title"></span><span id="cvMeta" class="ov-count"></span><span class="sp"></span><button id="cvGo" type="button" class="cv-go" data-i18n="cv.go" data-i18n-title="cv.go.title"></button><button id="cvClose" type="button" class="xbtn" data-i18n-title="common.closeEsc">✕</button></div>
    <div class="ov-tools"><input id="cvFilter" type="text" autocomplete="off" spellcheck="false" data-i18n-ph="cv.filter.ph"><span id="cvHits" class="cv-hits"></span><button id="cvPrev" type="button" class="cv-nav" data-i18n-title="cv.prev">▲</button><button id="cvNext" type="button" class="cv-nav" data-i18n-title="cv.next">▼</button></div>
    <div id="cvList"></div>
  </div>
</div>

<div id="kbmDlg">
  <div class="ov-box kbm-box">
    <div class="ov-head"><span data-i18n="kbm.title"></span><span id="kbmCount" class="ov-count"></span><span class="sp"></span><button id="kbmClose" type="button" class="xbtn" data-i18n-title="common.closeEsc">✕</button></div>
    <div id="kbmTabs" class="kbm-tabs"></div>
    <div id="kbmTools" class="ov-tools"><input id="kbmFilter" type="text" autocomplete="off" spellcheck="false" data-i18n-ph="kbm.filter.ph"><div id="kbmSrc" class="kbm-src"></div></div>
    <div id="kbmBulk" class="ov-bulk">
      <span id="kbmPicked"></span><span class="sp"></span>
      <button type="button" data-bulk="reimport" data-i18n="kbm.b.reimport"></button><button type="button" data-bulk="reindex" data-i18n="kbm.b.reindex"></button><button type="button" data-bulk="del" class="danger" data-i18n="kb.set.del"></button><button type="button" data-bulk="none" data-i18n="ov.clearPick"></button>
    </div>
    <div id="kbmList"></div>
  </div>
</div>

<div id="raDlg">
  <div class="ov-box ra-box">
    <div class="ov-head"><span data-i18n="ra.title"></span><span id="raModel" class="ov-count"></span><span class="sp"></span><button id="raClose" type="button" class="xbtn" data-i18n-title="common.closeEsc">✕</button></div>
    <p class="ra-scope" data-i18n="ra.scope"></p>
    <div id="raLog"></div>
    <div class="ra-ask"><textarea id="raInput" rows="2" spellcheck="false" data-i18n-ph="ra.ph"></textarea><button id="raSend" type="button" class="st-btn"></button></div>
  </div>
</div>

<div id="afDlg">
  <div class="imp-box af-box">
    <div class="imp-head"><span class="af-title"><span data-i18n="af.title"></span><button id="afHelp" type="button" class="th-help" data-i18n-title="af.help.btn">?</button></span><button id="afClose" type="button" class="xbtn">✕</button></div>
    <div id="afHelpPop" class="af-pop"></div>
    <div id="afBody"></div>
    <div id="afFoot" class="imp-foot"></div>
  </div>
</div>

<div id="asuDlg">
  <div class="imp-box asu-box">
    <div class="imp-head"><span data-i18n="asu.title"></span><button id="asuClose" type="button" class="xbtn">✕</button></div>
    <div id="asuBody"></div>
    <div id="asuFoot" class="imp-foot"></div>
  </div>
</div>
<div id="kbsDlg">
  <div class="imp-box asu-box">
    <div class="imp-head"><span data-i18n="kbs.title"></span><button id="kbsClose" type="button" class="xbtn">✕</button></div>
    <div id="kbsBody"></div>
    <div id="kbsFoot" class="imp-foot"></div>
  </div>
</div>
<div id="vlDlg">
  <div class="imp-box vl-box">
    <div class="imp-head"><span data-i18n="vl.title"></span><button id="vlClose" type="button" class="xbtn">✕</button></div>
    <div id="vlBody"></div>
    <div id="vlFoot" class="imp-foot"></div>
  </div>
</div>

<div id="clDlg">
  <div class="imp-box cl-box">
    <div class="imp-head"><span id="clTitle"></span></div>
    <div id="clBody"></div>
    <div id="clFoot" class="imp-foot"></div>
  </div>
</div>

<div id="autoDlg">
  <div class="imp-box auto-box">
    <div class="imp-head"><span id="autoTitle"></span></div>
    <div id="autoBody"></div>
    <div id="autoFoot" class="imp-foot"></div>
  </div>
</div>

<div id="orgDlg">
  <div class="imp-box">
    <div class="imp-head"><span id="orgTitle"></span></div>
    <div id="orgBody"></div>
    <div class="imp-foot"><span class="sp"></span><button id="orgCancel" type="button"></button></div>
  </div>
</div>

<div id="cimDlg">
  <div class="imp-box cim-box">
    <div class="imp-head"><span id="cimTitle"></span><button id="cimClose" type="button" class="xbtn">✕</button></div>
    <div id="cimBody"></div>
    <div class="imp-foot"><div id="cimTarget" class="cim-target"></div><span class="sp"></span><button id="cimCancel" type="button"></button><button id="cimOk" type="button"></button></div>
  </div>
</div>

<div id="ovDlg">
  <div class="ov-box">
    <div class="ov-head"><span><span data-i18n="ov.title"></span>　<b id="ovTab"></b></span><span id="ovCount" class="ov-count"></span><span class="sp"></span><button id="ovClose" type="button" class="xbtn" data-i18n-title="common.closeEsc">✕</button></div>
    <div class="ov-tools">
      <input id="ovFilter" type="text" autocomplete="off" spellcheck="false" data-i18n-ph="ov.filter.ph">
      <div id="ovSort" class="ov-sort"></div>
      <button id="ovExpand" type="button" class="ov-tbtn"></button>
      <span class="sp"></span>
      <button id="ovFill" type="button" class="ov-tbtn ov-ai-tool"></button>
      <button id="ovCluster" type="button" class="ov-tbtn ov-ai-tool" data-i18n="ov.cluster" data-i18n-title="ov.cluster.title"></button>
    </div>
    <div id="ovFillBar" class="ov-fillbar" hidden></div>
    <div id="ovBulk" class="ov-bulk">
      <label><input id="ovAll" type="checkbox"> <span data-i18n="ov.all"></span></label><span id="ovPicked"></span><span class="sp"></span>
      <button type="button" data-bulk="copy" data-i18n="ov.copy"></button><button type="button" data-bulk="active" data-i18n="ov.activate"></button><button type="button" data-bulk="inactive" data-i18n="ov.deactivate"></button><button type="button" data-bulk="del" class="danger" data-i18n="ov.delete"></button><button type="button" data-bulk="graph" data-i18n="ov.toGraph" data-i18n-title="ov.toGraph.title"></button><button type="button" data-bulk="none" data-i18n="ov.clearPick"></button>
    </div>
    <div id="ovList"></div>
  </div>
</div>

<div id="noteDlg">
  <div class="nm-head"><span><span data-i18n="note.title"></span>　<b id="nmTab"></b></span><span class="sp"></span><button id="nmClose" type="button" class="xbtn" data-i18n-title="note.close.title">✕</button></div>
  <div class="nm-main">
    <aside class="nm-left">
      <div class="nm-left-h"><span id="nmIdxName"></span><span class="nm-left-btns"><button id="nmIdxView" type="button" class="nm-view" data-i18n-title="note.view.title"></button><button id="nmIdxToggle" type="button" class="nm-fold" data-i18n-title="note.idx.fold">⟨</button></span></div>
      <div id="nmIdx"></div>
      <button id="nmIdxOpen" type="button" class="nm-unfold" data-i18n-title="note.idx.unfold">⟩</button>
    </aside>
    <div id="nmScroll"><article id="nmPage" class="nm-page"></article></div>
    <div id="nmSelBar" class="nm-selbar"></div>
    <aside class="nm-side">
      <div id="nmTutor" class="nm-tutor"></div>
      <div class="nm-tools">
        <div id="nmColors" class="cswatch nm-colors"></div>
        <div id="nmKeys" class="nm-keys"></div>
      </div>
    </aside>
  </div>
</div>

<div id="chatDlg">
  <div class="ch-box">
    <div class="ov-head"><span><span data-i18n="chat.title"></span>　<b id="chatTab"></b></span>
      <label class="qa-live" data-i18n-title="chat.build.title"><input id="chatBuild" type="checkbox" checked> <span data-i18n="chat.build"></span></label><button id="chatLevel" type="button" class="ch-level"></button>
      <label id="chatAutoBox" class="qa-live" data-i18n-title="chat.auto.title"><input id="chatAuto" type="checkbox"> <span data-i18n="chat.auto"></span></label>
      <span class="sp"></span><button id="chatNew" type="button" class="ch-new" data-i18n-title="chat.new.title" data-i18n="chat.new"></button><button id="chatClose" type="button" class="xbtn" data-i18n-title="chat.close.title">✕</button></div>
    <div class="ch-main">
      <aside class="ch-hist"><div class="ch-hist-h" data-i18n="chat.hist.title"></div><div id="chatHist"></div></aside>
      <div class="ch-col">
        <div id="chatLog"></div>
        <div id="chatFocus" class="ch-focus"></div>
        <div class="ch-bar"><button id="chatAttach" type="button" data-i18n-title="chat.attach.title">📎 <span data-i18n="chat.attach"></span></button><span id="chatScope"></span><span id="chatKb"></span></div>
        <div id="chatFiles"></div>
        <div class="ch-ask"><textarea id="chatInput" rows="3" data-i18n-ph="chat.ph"></textarea><div class="ch-btns"><button id="chatMode" type="button"></button><button id="chatSend" type="button" data-i18n="chat.send"></button></div></div>
      </div>
      <aside class="ch-side">
        <div id="chatDrafts" class="qa-drafts"></div>
        <div class="ch-side-empty ch-side-draft" data-i18n-html="chat.side"></div>
        <div class="ch-side-empty ch-side-direct" data-i18n-html="chat.side.direct"></div>
      </aside>
    </div>
  </div>
</div>

<div id="pdfView">
  <div class="pdf-bar">
    <span id="pdfTitle" class="pdf-title"></span>
    <button id="pdfPrev" type="button" data-i18n-title="pdf.prev">‹</button>
    <input id="pdfPage" type="number" min="1" value="1"><span id="pdfPageInfo"></span>
    <button id="pdfNext" type="button" data-i18n-title="pdf.next">›</button>
    <button id="pdfZoomOut" type="button" data-i18n-title="pdf.zoomOut">－</button><span id="pdfZoom"></span><button id="pdfZoomIn" type="button" data-i18n-title="pdf.zoomIn">＋</button>
    <button id="pdfFit" type="button" data-i18n="pdf.fit"></button>
    <button id="pdfClose" type="button" class="xbtn" data-i18n-title="common.closeEsc">✕</button>
  </div>
  <div id="pdfQuote" class="pdf-quote"></div>
  <div id="pdfScroll"><div id="pdfPageBox"><canvas id="pdfCanvas"></canvas><div id="pdfHl"></div></div></div>
</div>

<div id="dlg">
  <div class="dlg-box" role="dialog" aria-modal="true" aria-labelledby="dlgTitle">
    <div id="dlgTitle" class="dlg-title"></div>
    <div id="dlgMsg" class="dlg-msg"></div>
    <input id="dlgInput" class="dlg-input" type="text" autocomplete="off" style="display:none">
    <label id="dlgNum" class="dlg-num" style="display:none"><span id="dlgNumLabel"></span><input id="dlgNumInput" type="number"></label>
    <div class="dlg-btns"><button id="dlgCancel" type="button" data-i18n="common.cancel"></button><button id="dlgAlt" type="button" style="display:none"></button><button id="dlgOk" type="button"></button></div>
  </div>
</div>

<div id="toast" aria-live="polite"></div>
`;

export function renderShell(root: HTMLElement): void {
  root.innerHTML = SHELL;
}
