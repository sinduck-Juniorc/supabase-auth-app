const panel = document.getElementById('panel');
const authScreen = document.getElementById('authScreen');
const tabs = document.getElementById('tabs');
const notice = document.getElementById('notice');
const backNav = document.getElementById('backNav');
const accountBtn = document.getElementById('accountBtn');
const logoutHeaderBtn = document.getElementById('logoutBtn');
const logoutAskDialog = document.getElementById('logoutAsk');
const exitAppHeaderBtn = document.getElementById('exitAppBtn');
const names = ['산행', '지도', '동행', '기록'];

function getAccountModal() {
  let el = document.getElementById('accountModal');
  if (!el) {
    el = document.createElement('dialog');
    el.id = 'accountModal';
    el.className = 'cloud-dialog';
    el.setAttribute('aria-labelledby', 'accountTitle');
    (document.querySelector('main') || document.body).append(el);
  }
  return el;
}
let tab = 0;
let hike = false;
let active = null;
let group = null;
let groupPolicy = 'hybrid';
let pending = null;
let lastWalk = null;
let echoReady = false;
let refocusStart = false;
let echoFrame = 0;
let startedUpdate = 0;
let mountain = mountains[0];
let mapCourse = mountains.find(item => item.kind !== 'village') || mountains[0];
let parkAllTrails = true;
let parkBaseMode = 'terrain';
let lastRealParkMode = 'terrain';
const mountainWalkCache = new Map();
const defaultVillageCenter = mountains[0].center.slice();
let accountGeneration = 0;
let bridge = null;
let mapView = null;
let route = [];
let routeId = 0;
let fetchingRoute = false;
let history = [];
let historyScrollTop = 0;
let hasMore = false;
let selected = null;
let waitingForFarewell = null;
let playIntroNext = false;
let prevTabFromLink = null;
let lastHomeBackAt = 0;
let homeBackTimer = 0;
let modeWordMorph = null;
let cloud = {configured: false, loggedIn: false, email: '', totalLocal: 0, syncedLocal: 0, lastSyncMs: 0, lastSyncNote: ''};
let authMode = 'login';
let authBusy = false;
let authBanner = null;
let draftEmail = '';
let startupAuthChecked = false;
let startupAuthGate = false;

function escapeHtml(text) {
  return String(text || '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}

function requestSignOut(skipConfirm = false) {
  if (authBusy || pending) return;
  if (hike || group) {
    const msg = '진행 중인 산책·동행 기록을 먼저 종료한 뒤 로그아웃해 주세요.';
    if (document.getElementById('accountModal')?.open) {
      authBanner = {ok: false, text: msg};
      renderAccountModal();
    } else {
      updateStatus(msg);
    }
    return;
  }
  if (!skipConfirm && logoutAskDialog && !logoutAskDialog.open) {
    const q = logoutAskDialog.querySelector('#logoutQuestion');
    if (q) {
      q.textContent = cloud.email
        ? cloud.email + ' 계정에서 로그아웃할까요?'
        : '현재 계정에서 로그아웃할까요?';
    }
    logoutAskDialog.returnValue = '';
    logoutAskDialog.showModal();
    return;
  }
  authBusy = true;
  authMode = 'login';
  authBanner = null;
  if (document.getElementById('accountModal')?.open) renderAccountModal();
  if (!send('authSignOut')) {
    authBusy = false;
  }
}

if (backNav) backNav.onclick = () => navigateBack(false);
if (accountBtn) accountBtn.onclick = () => openAccountModal();
if (logoutHeaderBtn) logoutHeaderBtn.onclick = () => requestSignOut(false);
if (logoutAskDialog) {
  logoutAskDialog.addEventListener('close', () => {
    if (logoutAskDialog.returnValue === 'confirmLogout') requestSignOut(true);
  });
}
if (exitAppHeaderBtn) {
  exitAppHeaderBtn.onclick = () => {
    if (pending) return;
    const dlg = document.getElementById('exitAsk');
    if (dlg && !dlg.open) {
      const q = dlg.querySelector('#exitQuestion');
      const okBtn = dlg.querySelector('button[value="finish"], button[value="closeApp"]');
      const cancelBtn = dlg.querySelector('button[value="cancel"]');
      if (hike || group) {
        if (q) q.textContent = '기록을 마치고 앱을 종료할까요?';
        if (cancelBtn) cancelBtn.textContent = '계속 걷기';
        if (okBtn) { okBtn.value = 'finish'; okBtn.textContent = '마치고 종료'; }
      } else {
        if (q) q.textContent = '에코 트레킹을 종료할까요?';
        if (cancelBtn) cancelBtn.textContent = '계속 이용';
        if (okBtn) { okBtn.value = 'closeApp'; okBtn.textContent = '앱 종료'; }
      }
      dlg.returnValue = '';
      dlg.showModal();
    } else if (hike || group) {
      finishHike(true);
    } else {
      send('closeApp');
    }
  };
}

function send(kind, fields = {}) {
  if (!bridge) {
    updateStatus('Android 앱에서 산행 기록과 동행 연결을 시작할 수 있어요.');
    return false;
  }
  bridge.postMessage(JSON.stringify({kind, ...fields, accountGeneration}));
  return true;
}

window.addEventListener('message', event => {
  if (event.data !== 'eco-trekking' || event.ports.length !== 1) return;
  bridge = event.ports[0];
  bridge.onmessage = event => receive(JSON.parse(event.data));
  send('state');
});

function formatElapsed(ms) {
  let seconds = Math.floor(Math.max(ms, 0) / 1000);
  return [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60]
    .map(value => String(value).padStart(2, '0')).join(':');
}

function formatDistance(meters) { return (meters/1000).toFixed(2) + ' km'; }

function updateStatus(message = '') {
  notice.textContent = message;
  notice.hidden = !message;
}

function launch(mode, fields = {}) {
  if (pending || !send('launch', {mode, mountain:mountain.name, ...fields})) return;
  pending = mode;
  lockActions();
}

function lockActions() {
  for (const button of document.querySelectorAll('#action, #leave, [data-group-command]')) button.disabled = Boolean(pending);
  const leaveBtn = document.getElementById('leave');
  if (leaveBtn) leaveBtn.hidden = !(hike || group);
}

function finishHike(leaving = false) {
  if (pending) return;
  if (group && group.running && group.host) {
    const dialog = document.createElement('dialog');
    dialog.innerHTML = '<p>연결된 모든 단말기의 동행 기록을 마칠까요?</p><form method="dialog"><button value="cancel">계속 걷기</button><button value="finish">모두 종료</button></form>';
    document.body.appendChild(dialog);
    dialog.onclose = () => {
      dialog.remove();
      if (dialog.returnValue === 'finish' && group && group.running && group.host) stopRecording(leaving);
    };
    dialog.showModal();
    return;
  }
  stopRecording(leaving);
}

function stopRecording(leaving) {
  if (pending || !send('stop')) return;
  pending = leaving ? 'leave' : 'stop';
  lockActions();
}

function receive(data) {
  if (['history', 'route', 'mountainWalks'].includes(data.kind) &&
      data.accountGeneration !== accountGeneration) return;
  switch (data.kind) {
    case 'state': applyState(data); break;
    case 'alert':
      pending = null;
      lockActions();
      updateStatus(data.message);
      break;
    case 'history': applyHistory(data); break;
    case 'route':
      if (data.id !== routeId || data.from !== route.length) return;
      route.push(...data.route);
      fetchingRoute = false;
      mapView?.setRoute(route, Boolean(selected), selected || active);
      requestRoute();
      if (playIntroNext && mapView && route.length >= (selected?.points || 1)) {
        playIntroNext = false;
        mapView.playIntro(false);
      }
      break;
    case 'mapFix':
      if (mapView?.liveVillage && Number.isFinite(data.lon) && Number.isFinite(data.lat)) {
        if (!mapView.locationCenter) {
          mapView.locationCenter = [data.lon, data.lat];
          if (!mapView.rawRoute.length) mapView.bounds = null;
          mapView.staticViewKey = '';
        }
        mapView.myLocation = [data.lon, data.lat];
        mapView.draw();
      }
      break;
    case 'devices': showDevices(data); break;
    case 'mountainWalks':
      mountainWalkCache.set(data.mountain, data.points || []);
      if (mapView && mapView.mountain?.name === data.mountain) {
        mapView.setWalkedPoints(data.points || []);
      }
      break;
    case 'authResult': applyAuthResult(data); break;
    case 'back': navigateBack(true); break;
  }
}

function updateCloudChip() {
  if (accountBtn) {
    if (cloud.loggedIn) {
      accountBtn.textContent = '내 계정';
      accountBtn.classList.add('cloud-on');
    } else {
      accountBtn.textContent = '로그인';
      accountBtn.classList.remove('cloud-on');
    }
  }
  if (logoutHeaderBtn) {
    logoutHeaderBtn.hidden = !cloud.loggedIn;
  }
  requestAnimationFrame(alignBackButton);
}

function openAccountModal(initialMode) {
  if (!cloud.loggedIn) {
    if (initialMode) authMode = initialMode;
    authBanner = null;
    syncAuthGate();
    return;
  }
  const accountModal = getAccountModal();
  if (initialMode) authMode = initialMode;
  authBanner = null;
  renderAccountModal();
  if (!accountModal.open) accountModal.showModal();
}

function closeAccountModal() {
  const accountModal = getAccountModal();
  startupAuthGate = false;
  accountModal.classList.remove('startup-gate');
  if (accountModal.open) accountModal.close();
}

function renderUnauthedForm(container, rerender) {
  const fbHtml = authBanner
    ? '<div class="auth-feedback ' + (authBanner.ok ? 'ok' : 'err') + '">' + escapeHtml(authBanner.text) + '</div>'
    : '';

  if (authMode === 'findId') {
    const recentChip = cloud.lastUsedEmail
      ? '<div class="recent-hint-chip"><span>이 기기 최근 계정: <b>' + escapeHtml(cloud.lastUsedEmail) + '</b></span>' +
        '<button type="button" id="useRecentEmailBtn">바로 입력</button></div>'
      : '';
    container.innerHTML =
      '<h2 class="auth-card-title">가입 아이디(이메일) 찾기</h2>' +
      '<p class="auth-card-desc">가입 시(또는 계정 설정에서) 등록한 <b>이름(별명)</b>과 <b>휴대폰 번호</b>로 가입 이메일 힌트를 찾습니다.</p>' +
      recentChip + fbHtml +
      '<div class="auth-fields">' +
      '<input id="findNameInput" type="text" placeholder="등록한 이름 또는 별명">' +
      '<input id="findPhoneInput" type="tel" placeholder="등록한 휴대폰 번호 (예: 010-1234-5678)">' +
      '</div>' +
      '<div class="auth-sublinks">' +
      '<button type="button" class="auth-link-btn" id="backToLoginFromFind">← 로그인으로 돌아가기</button>' +
      '<button type="button" class="auth-link-btn" id="goResetFromFind">비밀번호 찾기 →</button></div>' +
      '<div class="cloud-modal-actions single">' +
      '<button type="button" id="findIdSubmitBtn" class="primary"' + (authBusy ? ' disabled' : '') + '>' +
      (authBusy ? '조회 중...' : '가입 이메일 조회') + '</button></div>';
    const useBtn = container.querySelector('#useRecentEmailBtn');
    if (useBtn) {
      useBtn.onclick = () => {
        draftEmail = cloud.lastUsedEmail;
        authMode = 'login';
        authBanner = {ok: true, text: '최근 로그인했던 이메일을 자동으로 채웠어요.'};
        rerender();
      };
    }
    container.querySelector('#backToLoginFromFind').onclick = () => { authMode = 'login'; authBanner = null; rerender(); };
    container.querySelector('#goResetFromFind').onclick = () => { authMode = 'resetPw'; authBanner = null; rerender(); };
    container.querySelector('#findIdSubmitBtn').onclick = () => {
      if (authBusy) return;
      const recName = container.querySelector('#findNameInput').value.trim();
      const recPhone = container.querySelector('#findPhoneInput').value.trim();
      if (!recName || recPhone.replace(/[^0-9]/g, '').length < 8) {
        authBanner = {ok: false, text: '이름(별명)과 휴대폰 번호를 정확히 입력해 주세요.'};
        rerender();
        return;
      }
      authBusy = true; authBanner = null; rerender();
      send('authFindId', {recName, recPhone});
    };
    return;
  }

  if (authMode === 'resetPw') {
    container.innerHTML =
      '<h2 class="auth-card-title">비밀번호 찾기 · 재설정</h2>' +
      '<p class="auth-card-desc">가입한 이메일로 재설정 메일을 보낸 뒤, 메일 링크를 클릭하거나 링크 주소를 아래에 붙여넣어 새 비밀번호를 설정하세요.</p>' +
      fbHtml +
      '<div class="auth-fields">' +
      '<input id="resetEmailInput" type="email" placeholder="가입한 이메일 주소" value="' + escapeHtml(draftEmail) + '">' +
      '<button type="button" id="sendResetMailBtn" style="background:#2f5947;color:#fff9e4;border:1px solid #d7c38a;padding:9px;border-radius:11px;font-size:14px;font-weight:600"' +
      (authBusy ? ' disabled' : '') + '>' + (authBusy ? '전송 중...' : '1단계 · 재설정 메일 보내기') + '</button>' +
      '</div>' +
      '<details class="account-subbox" open>' +
      '<summary>2단계 · 앱 안에서 바로 새 비밀번호 설정</summary>' +
      '<div class="auth-fields" style="margin-top:9px">' +
      '<input id="resetTokenInput" type="text" placeholder="메일의 Reset 버튼 링크 복사 붙여넣기">' +
      '<input id="resetNewPwInput" type="password" placeholder="새 비밀번호 입력 (6자리 이상)">' +
      '<button type="button" id="completeResetBtn" class="primary" style="background:linear-gradient(135deg,#386851,#274d3c);color:#fff9e4;border:1px solid #e2cd94;padding:9px;border-radius:11px;font-size:14px;font-weight:600"' +
      (authBusy ? ' disabled' : '') + '>새 비밀번호로 변경 및 로그인</button></div></details>' +
      '<div class="auth-sublinks" style="margin-top:8px">' +
      '<button type="button" class="auth-link-btn" id="backToLoginFromReset">← 로그인으로 돌아가기</button>' +
      '<button type="button" class="auth-link-btn" id="goFindFromReset">아이디 찾기 →</button></div>';
    container.querySelector('#backToLoginFromReset').onclick = () => { authMode = 'login'; authBanner = null; rerender(); };
    container.querySelector('#goFindFromReset').onclick = () => { authMode = 'findId'; authBanner = null; rerender(); };
    container.querySelector('#sendResetMailBtn').onclick = () => {
      if (authBusy) return;
      const email = container.querySelector('#resetEmailInput').value.trim();
      draftEmail = email;
      if (!email.includes('@')) {
        authBanner = {ok: false, text: '가입한 이메일 주소를 먼저 입력해 주세요.'};
        rerender();
        return;
      }
      authBusy = true; authBanner = null; rerender();
      send('authResetRequest', {email});
    };
    container.querySelector('#completeResetBtn').onclick = () => {
      if (authBusy) return;
      const email = container.querySelector('#resetEmailInput').value.trim();
      const tokenOrUrl = container.querySelector('#resetTokenInput').value.trim();
      const newPassword = container.querySelector('#resetNewPwInput').value;
      draftEmail = email;
      if (!tokenOrUrl || newPassword.length < 6) {
        authBanner = {ok: false, text: '복구 링크(또는 코드)와 6자리 이상의 새 비밀번호를 입력해 주세요.'};
        rerender();
        return;
      }
      authBusy = true; authBanner = null; rerender();
      send('authResetComplete', {email, tokenOrUrl, newPassword});
    };
    return;
  }

  const isSignup = authMode === 'signup';
  container.innerHTML =
    '<div class="auth-tabs" role="tablist">' +
    '<button type="button" id="tabLogin" class="' + (!isSignup ? 'active' : '') + '">기존 회원 로그인</button>' +
    '<button type="button" id="tabSignup" class="' + (isSignup ? 'active' : '') + '">신규 회원 가입</button></div>' +
    '<p class="auth-card-desc">' + (isSignup
      ? '이름·휴대폰 번호를 함께 적어 두시면 나중에 이메일을 잊어도 [아이디 찾기]로 바로 확인할 수 있어요.'
      : '로그인해 두면 다음 앱 실행부터는 이 화면 없이 자동으로 [산책 준비] 단계로 바로 들어갑니다.') + '</p>' +
    fbHtml +
    '<div id="authForm" class="auth-fields">' +
    '<input id="authEmail" type="email" placeholder="이메일 주소 (예: user@email.com)" autocomplete="email" value="' + escapeHtml(draftEmail || cloud.lastUsedEmail || '') + '">' +
    '<input id="authPassword" type="password" placeholder="비밀번호 (6자리 이상)" autocomplete="' + (isSignup ? 'new-password' : 'current-password') + '">' +
    (isSignup
      ? '<input id="authRecName" type="text" placeholder="이름 또는 별명 (아이디 찾기용 · 권장)">' +
        '<input id="authRecPhone" type="tel" placeholder="휴대폰 번호 (아이디 찾기용 · 예: 010-1234-5678)">'
      : '') +
    (!isSignup
      ? '<div class="auth-sublinks">' +
        '<button type="button" class="auth-link-btn" id="openFindIdBtn">아이디(이메일) 찾기</button>' +
        '<button type="button" class="auth-link-btn" id="openResetPwBtn">비밀번호 찾기(재설정)</button></div>'
      : '') +
    '<div class="cloud-modal-actions single">' +
    '<button type="button" id="authSubmitBtn" class="primary"' + (authBusy ? ' disabled' : '') + '>' +
    (authBusy ? '처리 중...' : (isSignup ? '회원가입하고 시작하기' : '로그인하고 시작하기')) + '</button>' +
    '</div></div>';

  container.querySelector('#tabLogin').onclick = () => {
    draftEmail = container.querySelector('#authEmail')?.value || draftEmail;
    authMode = 'login'; authBanner = null; rerender();
  };
  container.querySelector('#tabSignup').onclick = () => {
    draftEmail = container.querySelector('#authEmail')?.value || draftEmail;
    authMode = 'signup'; authBanner = null; rerender();
  };
  const findBtn = container.querySelector('#openFindIdBtn');
  if (findBtn) {
    findBtn.onclick = () => {
      draftEmail = container.querySelector('#authEmail')?.value || draftEmail;
      authMode = 'findId'; authBanner = null; rerender();
    };
  }
  const resetBtn = container.querySelector('#openResetPwBtn');
  if (resetBtn) {
    resetBtn.onclick = () => {
      draftEmail = container.querySelector('#authEmail')?.value || draftEmail;
      authMode = 'resetPw'; authBanner = null; rerender();
    };
  }
  const submitAuth = () => {
    if (authBusy) return;
    const email = container.querySelector('#authEmail').value.trim();
    const password = container.querySelector('#authPassword').value;
    const recName = container.querySelector('#authRecName')?.value.trim() || '';
    const recPhone = container.querySelector('#authRecPhone')?.value.trim() || '';
    draftEmail = email;
    if (!email.includes('@') || password.length < 6) {
      authBanner = {ok: false, text: '올바른 이메일과 6자리 이상의 비밀번호를 입력해 주세요.'};
      rerender();
      return;
    }
    authBusy = true; authBanner = null; rerender();
    const fields = isSignup ? {email, password, recName, recPhone} : {email, password};
    if (!send(isSignup ? 'authSignUp' : 'authSignIn', fields)) {
      authBusy = false;
      rerender();
    }
  };
  container.querySelector('#authSubmitBtn').onclick = submitAuth;
  container.querySelector('#authPassword').onkeydown = event => {
    if (event.key === 'Enter' && !isSignup) { event.preventDefault(); submitAuth(); }
  };
}

function renderAuthScreen() {
  if (!authScreen) return;
  authScreen.innerHTML =
    '<div class="auth-hero">' +
    '<h1>걸음마다 피어나는<br>동화 산책</h1>' +
    '<p>신규 회원은 로그인 후 시작하며, 한 번 로그인한 회원은 자동으로 산책 준비 화면으로 들어갑니다.</p></div>' +
    '<div class="auth-screen-card" id="authScreenCard"></div>';
  renderUnauthedForm(authScreen.querySelector('#authScreenCard'), renderAuthScreen);
}

function syncAuthGate(refreshForm = false) {
  document.body.classList.remove('auth-checking');
  const needsAuth = !cloud.loggedIn && !hike && !group && !document.body.classList.contains('departed');
  const wasGated = document.body.classList.contains('auth-gate');
  if (needsAuth) {
    closeAccountModal();
    document.body.classList.add('auth-gate');
    if (authScreen) {
      authScreen.hidden = false;
      if (!wasGated || refreshForm) renderAuthScreen();
    }
  } else {
    document.body.classList.remove('auth-gate');
    if (authScreen) authScreen.hidden = true;
    if (wasGated) {
      authScreen?.replaceChildren();
      tab = 0;
      if (!hike && !group) mountain = mountains[0];
      show();
    }
  }
}

function renderAccountModal() {
  const accountModal = getAccountModal();
  const fbHtml = authBanner
    ? '<div class="auth-feedback ' + (authBanner.ok ? 'ok' : 'err') + '">' + escapeHtml(authBanner.text) + '</div>'
    : '';
  if (cloud.loggedIn) {
    const syncTimeText = cloud.lastSyncMs
      ? new Date(cloud.lastSyncMs).toLocaleString('ko-KR', {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'})
      : '아직 확인 전';
    const recStatus = cloud.recoverySaved
      ? '등록됨 (' + escapeHtml(cloud.recoveryName || '본인 확인 완료') + ')'
      : '미등록 · 등록해 두면 이메일을 잊어도 찾을 수 있어요';
    accountModal.innerHTML =
      '<h2 id="accountTitle">☁ 클라우드 자동 백업 켜짐</h2>' +
      '<p><b>' + escapeHtml(cloud.email) + '</b> 계정으로 연결되어 있습니다.<br>' +
      '휴대폰을 바꾸더라도 이 계정으로 로그인하면 내 모든 산책·등산 기록이 자동으로 복구됩니다.</p>' +
      '<div class="auth-feedback ok">백업 상태: 이 기기 기록 <b>' + (cloud.totalLocal || 0) + '건</b> 중 <b>' +
      (cloud.syncedLocal || 0) + '건</b> 보관됨 · 최근 확인 ' + escapeHtml(syncTimeText) +
      '<br><small style="color:#d6efe0">' + keepAliveLabel() + '</small></div>' +
      fbHtml +
      '<details class="account-subbox"' + (!cloud.recoverySaved ? ' open' : '') + '>' +
      '<summary>아이디 찾기용 이름·연락처 설정 (' + recStatus + ')</summary>' +
      '<div class="auth-fields" style="margin-top:9px">' +
      '<input id="recNameInput" type="text" placeholder="이름 또는 별명 (예: 김산책)" value="' + escapeHtml(cloud.recoveryName || '') + '">' +
      '<input id="recPhoneInput" type="tel" placeholder="휴대폰 번호 (예: 010-1234-5678)">' +
      '<button type="button" id="saveRecoveryBtn" style="background:#2f5947;color:#fff9e4;border:1px solid #d7c38a;padding:8px;border-radius:10px;font-size:13.5px;font-weight:600"' +
      (authBusy ? ' disabled' : '') + '>아이디 찾기 정보 저장</button></div></details>' +
      '<details class="account-subbox"><summary>비밀번호 바로 변경</summary>' +
      '<div class="auth-fields" style="margin-top:9px">' +
      '<input id="changePwInput" type="password" placeholder="새 비밀번호 입력 (6자리 이상)">' +
      '<button type="button" id="changePwBtn" style="background:#264546;color:#fffdf4;border:1px solid #ffffff55;padding:8px;border-radius:10px;font-size:13.5px;font-weight:600"' +
      (authBusy ? ' disabled' : '') + '>새 비밀번호 저장</button></div></details>' +
      '<div class="cloud-modal-actions">' +
      '<button type="button" id="modalClose">닫기</button>' +
      '<button type="button" id="modalSignOut"' + (authBusy ? ' disabled' : '') + '>로그아웃</button>' +
      '<button type="button" id="modalSyncNow" class="primary"' + (authBusy ? ' disabled' : '') + '>' +
      (authBusy ? '동기화 중...' : '지금 백업 · 복구') + '</button></div>';
    accountModal.querySelector('#modalClose').onclick = () => closeAccountModal();
    accountModal.querySelector('#modalSignOut').onclick = () => requestSignOut(true);
    accountModal.querySelector('#modalSyncNow').onclick = () => {
      authBusy = true; authBanner = null; renderAccountModal(); send('cloudSync', {forceAll: true});
    };
    accountModal.querySelector('#saveRecoveryBtn').onclick = () => {
      const recName = accountModal.querySelector('#recNameInput').value.trim();
      const recPhone = accountModal.querySelector('#recPhoneInput').value.trim();
      if (!recName || recPhone.replace(/[^0-9]/g, '').length < 8) {
        authBanner = {ok: false, text: '이름(별명)과 휴대폰 번호(숫자 8자리 이상)를 입력해 주세요.'};
        renderAccountModal();
        return;
      }
      authBusy = true; authBanner = null; renderAccountModal();
      send('authSaveRecovery', {recName, recPhone});
    };
    accountModal.querySelector('#changePwBtn').onclick = () => {
      const newPassword = accountModal.querySelector('#changePwInput').value;
      if (!newPassword || newPassword.length < 6) {
        authBanner = {ok: false, text: '새 비밀번호는 6자리 이상으로 입력해 주세요.'};
        renderAccountModal();
        return;
      }
      authBusy = true; authBanner = null; renderAccountModal();
      send('authUpdatePassword', {newPassword});
    };
    return;
  }
  renderUnauthedForm(accountModal, renderAccountModal);
}

function keepAliveLabel() {
  return cloud.keepAliveScheduled ? '3일 주기 서버 점검 예약됨' : '서버 점검 예약 확인 안 됨';
}

function setCloudState(next) {
  const identity = state => state.loggedIn ? state.userId || state.email : '';
  const changedAccount = identity(cloud) !== identity(next);
  cloud = next;
  if (changedAccount) {
    accountGeneration++;
    history = [];
    hasMore = false;
    historyScrollTop = 0;
    lastWalk = null;
    waitingForFarewell = null;
    selected = null;
    playIntroNext = false;
    active = null;
    hike = false;
    group = null;
    pending = null;
    route = [];
    routeId = 0;
    fetchingRoute = false;
    mountainWalkCache.clear();
    mountains[0].center = defaultVillageCenter.slice();
    closeAccountModal();
    if (document.body.classList.contains('departed')) returnHome();
    tab = 0;
    show();
  }
  updateCloudChip();
}

function applyAuthResult(data) {
  const accountModal = getAccountModal();
  authBusy = false;
  if (data.cloud) setCloudState(data.cloud);
  if (data.needsEmailConfirm) {
    authMode = 'login';
    draftEmail = data.email || draftEmail;
    authBanner = {ok: true, text: data.message};
    syncAuthGate(true);
    if (accountModal?.open) renderAccountModal();
    return;
  }
  authBanner = data.message ? {ok: Boolean(data.ok), text: data.message} : null;
  if (cloud.loggedIn) {
    if (document.body.classList.contains('auth-gate')) {
      authBanner = null;
    }
    syncAuthGate(true);
    if (accountModal?.open) renderAccountModal();
  } else {
    if (cloud.lastUsedEmail && !draftEmail) draftEmail = cloud.lastUsedEmail;
    closeAccountModal();
    selected = null;
    tab = 0;
    syncAuthGate(true);
  }
  if (data.ok && data.message) updateStatus(data.message);
  mountainWalkCache.clear();
  if (data.reloadHistory || tab === 3) send('history');
}

function canStepBackInUi() {
  if (document.body.classList.contains('departed')) return false;
  if (tab === 3 && selected) return true;
  const joinDetails = panel.querySelector('#joinDetails');
  if (tab === 2 && joinDetails && !joinDetails.hidden) return true;
  return tab !== 0;
}

function alignBackButton() {
  const head = panel.querySelector('.panel-head');
  const exitBtn = document.getElementById('exitAppBtn');
  if (!head || !exitBtn) return;
  const headRect = head.getBoundingClientRect();
  const exitRect = exitBtn.getBoundingClientRect();
  const rightOffset = Math.max(0, Math.round(headRect.right - exitRect.right));
  head.style.paddingRight = rightOffset + 'px';
}

window.addEventListener('resize', alignBackButton);

function panelHeading(titleText, backLabel = '← 뒤로') {
  return '<div class="panel-head"><h1>' + titleText + '</h1><button type="button" id="backNav" aria-label="뒤로 가기">' + backLabel + '</button></div>';
}

function updateBackButton() {
  const btn = panel.querySelector('#backNav');
  if (!btn) return;
  const showBack = canStepBackInUi();
  btn.hidden = !showBack;
  btn.onclick = () => navigateBack(false);
  if (showBack) requestAnimationFrame(alignBackButton);
}

function navigateBack(fromSystem = false) {
  const accountModal = document.getElementById('accountModal');
  if (accountModal?.open) {
    closeAccountModal();
    return true;
  }
  const exitDialog = document.getElementById('exitAsk');
  if (exitDialog?.open) {
    exitDialog.close('cancel');
    return true;
  }
  if (logoutAskDialog?.open) {
    logoutAskDialog.close('cancel');
    return true;
  }
  if (document.body.classList.contains('auth-gate')) {
    if (authMode === 'findId' || authMode === 'resetPw') {
      authMode = 'login';
      authBanner = null;
      renderAuthScreen();
      return true;
    }
    if (fromSystem) {
      const now = performance.now();
      if (lastHomeBackAt > 0 && now - lastHomeBackAt < 2000) {
        lastHomeBackAt = 0;
        clearTimeout(homeBackTimer);
        updateStatus();
        send('closeApp');
      } else {
        lastHomeBackAt = now;
        const msg = '뒤로 가기를 한 번 더 누르면 앱을 닫습니다.';
        updateStatus(msg);
        clearTimeout(homeBackTimer);
        homeBackTimer = setTimeout(() => {
          if (notice.textContent === msg) updateStatus();
        }, 2200);
      }
      return true;
    }
    return false;
  }
  if (document.body.classList.contains('departed')) {
    if (typeof returnHome === 'function') returnHome();
    return true;
  }
  if (tab === 3 && selected) {
    selected = null;
    playIntroNext = false;
    show();
    return true;
  }
  if (tab === 2) {
    const joinDetails = panel.querySelector('#joinDetails');
    if (joinDetails && !joinDetails.hidden) {
      joinDetails.hidden = true;
      if (bridge) send('stopScan');
      updateStatus();
      updateBackButton();
      return true;
    }
  }
  if (tab !== 0) {
    const dest = (tab === 1 && prevTabFromLink === 2 && group) ? 2 : 0;
    prevTabFromLink = null;
    chooseTab(dest);
    return true;
  }
  if (fromSystem) {
    const now = performance.now();
    if (lastHomeBackAt > 0 && now - lastHomeBackAt < 2000) {
      lastHomeBackAt = 0;
      clearTimeout(homeBackTimer);
      updateStatus();
      send('closeApp');
    } else {
      lastHomeBackAt = now;
      const msg = (hike || group)
        ? '기록 진행 중이에요. 한 번 더 누르면 기록을 유지한 채 화면만 닫습니다.'
        : '뒤로 가기를 한 번 더 누르면 앱을 닫습니다.';
      updateStatus(msg);
      clearTimeout(homeBackTimer);
      homeBackTimer = setTimeout(() => {
        if (notice.textContent === msg) updateStatus();
      }, 2200);
    }
    return true;
  }
  return false;
}

function applyState(data) {
  if (data.cloud) {
    setCloudState(data.cloud);
  }
  if (Array.isArray(data.lastCenter) && data.lastCenter.length === 2) {
    mountains[0].center = [Number(data.lastCenter[0]), Number(data.lastCenter[1])];
  }
  const prior = active;
  const priorGroup = group;
  if (prior && !data.active && !data.message && tab !== 0) chooseTab(0);
  active = data.active || null;
  group = data.group || null;
  hike = Boolean(active);
  startedUpdate = performance.now();
  if (hike || group) mountain = mountains.find(item => item.name === (active?.mountain || group?.mountain)) || mountain;
  const finished = prior && !active;
  const groupDetachedToSolo = Boolean(priorGroup && priorGroup.running && !group && active);
  const groupChanged = JSON.stringify(priorGroup) !== JSON.stringify(group);
  const changed = Boolean(prior) !== hike || groupChanged;
  if (pending === 'leave' && !active && !group && !data.message) {
    pending = null;
    send('closeApp');
    return;
  }
  if (finished && !data.message) {
    waitingForFarewell = prior;
    pending = null;
    send('history');
    return;
  }
  if (finished) {
    lastWalk = prior;
    send('history');
  }
  if ((changed && pending !== 'leave') || data.message || (pending === 'stop' && !group && !active)) pending = null;
  if (document.body.classList.contains('departed')) return;
  const sharedStart = hike && group?.running && (!prior || !priorGroup?.running);
  const startAnimation = sharedStart || (hike && !prior && !group);
  if (startAnimation) echoReady = false;
  if (groupDetachedToSolo && tab === 2) {
    tab = 1;
    show();
  } else if (startAnimation || (changed && !(prior && active && (tab === 0 || tab === 1)))) {
    if (sharedStart && tab !== 0) chooseTab(0);
    else show();
    if (startAnimation) {
      startEcho();
      if (refocusStart && document.activeElement === document.body) panel.querySelector('#action')?.focus({preventScroll: true});
      refocusStart = false;
    }
  }
  if (groupDetachedToSolo && mapView) {
    mapView.flashBadge('동행 연결이 멀어져 동행만 닫고 내 GPS 기록을 이어갑니다', 3400);
  }
  lockActions();
  updateStatus(data.message);
  updateStats();
  requestRoute();
  syncAuthGate();
}

function applyHistory(data) {
  if (!data.before) mountainWalkCache.clear();
  const page = data.entries.slice(0,25);
  history = data.before ? history.concat(page) : page;
  hasMore = data.entries.length > 25;
  if (waitingForFarewell) {
    const ended = history.find(item => item.id === waitingForFarewell.id);
    lastWalk = ended || waitingForFarewell;
    waitingForFarewell = null;
    farewell();
    return;
  }
  if (lastWalk) lastWalk = history.find(item => item.id === lastWalk.id) || lastWalk;
  if (tab === 3 && !selected && !document.body.classList.contains('departed')) show();
}

function requestRoute() {
  if (!mapView) return;
  const record = tab === 1 ? active : selected;
  const id = record?.id || 0;
  if (routeId !== id) {
    routeId = id;
    route = [];
    fetchingRoute = false;
  }
  if (!id || route.length >= record.points || fetchingRoute) return;
  fetchingRoute = send('route', {id, from:route.length});
}

function chooseTab(index) {
  if (tab === 2 && index !== 2 && bridge) send('stopScan');
  if (index === 3 && tab !== 3) historyScrollTop = 0;
  selected = null;
  playIntroNext = false;
  lastHomeBackAt = 0;
  if (index !== 1) prevTabFromLink = null;
  tab = index;
  show();
  if (tab === 3) send('history');
}

function show() {
  const focused = document.activeElement;
  const refocusTab = focused?.matches('button:focus-visible') && (tabs.contains(focused) || focused.id === 'viewMountain');
  mapView?.dispose();
  mapView = null;
  const main = panel.closest('main');
  main.dataset.tab = tab;
  tabs.replaceChildren(...names.map((name,index) => {
    const button = document.createElement('button');
    const material = ['hike', 'map', 'group', 'history'][index];
    button.classList.add('storybook-bookmark', 'storybook-bookmark--' + material);
    button.innerHTML = '<span class="storybook-face" aria-hidden="true"></span><span>' + name + '</span>';
    button.classList.toggle('active', tab === index);
    if (tab === index) button.setAttribute('aria-current','page');
    button.onclick = () => chooseTab(index);
    return button;
  }));
  if (tab === 0) showHike();
  if (tab === 1) showMap();
  if (tab === 2) showGroup();
  if (tab === 3) showHistory();
  lockActions();
  updateBackButton();
  if (refocusTab) tabs.children[tab]?.focus({preventScroll: true});
}

function mountainLabel(item) {
  return item.kind === 'village' ? '산책 모드' : item.name;
}

function mountainPicker(disabled, extraClass = '', {includeVillage = true, current = mountain} = {}) {
  let rank = 0;
  return '<label class="mountain-picker ' + extraClass + '">코스 선택 <select id="mountain"' + (disabled ? ' disabled' : '') + '>' +
    mountains.map((item, idx) => {
      if (!includeVillage && item.kind === 'village') return '';
      if (item.kind !== 'village') rank++;
      return '<option value="' + idx + '"' + (current === item ? ' selected' : '') + '>' + mountainLabel(item, rank) + '</option>';
    }).join('') + '</select></label>';
}

function bindMountain(selectAction, {syncHome = true} = {}) {
  const el = panel.querySelector('#mountain');
  if (!el) return;
  el.onchange = event => {
    const chosen = mountains[Number(event.target.value)];
    if (chosen.kind !== 'village') mapCourse = chosen;
    if (syncHome || mountain.kind !== 'village') mountain = chosen;
    selectAction(chosen);
  };
}

function showHike() {
  let prevIsVillage = mountain.kind === 'village';
  const curWord = prevIsVillage ? '산책' : '산행';
  const suffix = hike ? (prevIsVillage ? ' 기록 중' : ' 중') : ' 준비';
  panel.innerHTML = '<h1 id="hikeHeading">' + curWord + suffix + '</h1>' +
    mountainPicker(Boolean(hike || group), 'home-place-picker') +
    '<div class="dialface">' +
    (hike ? '<div aria-hidden="true" class="butterflies"><i><em></em></i><i><em></em></i><i><em></em></i></div>' : '') +
    '<button id="action" class="hike-control ' + (hike ? 'running' : '') +
    '"><span class="globe-face" aria-hidden="true"><span class="globe-axis"><i></i><i></i><i></i><i></i>' +
    '<span class="story-button__scene-object"></span><span class="story-button__scene-object"></span>' +
    '<span class="story-button__scene-object"></span><span class="story-button__scene-object"></span>' +
    '<span class="story-button__scene-object"></span></span></span>' +
    '<small' + (hike && echoReady ? ' class="echo-lit"' : '') + '>' +
    (hike ? (echoReady ? 'Echo' : '작동 중') : '준비됨') + '</small>' +
    '<span id="actionLabel" class="storybook-action-label">' + (hike ? '기록 종료' : group ? '동행 준비' : (prevIsVillage ? '운동 시작' : '산행 시작')) + '</span></button></div>' +
    '<article class="stats"><div><small>경과 시간</small><b id="elapsed">00:00:00</b></div>' +
    '<div><small>이동 거리</small><b id="distance">0.00 km</b></div></article>' +
    '<button class="mountain-link" id="viewMountain"></button><p class="relay" id="recordState" hidden></p>';
  panel.querySelector('#action').onclick = (event) => {
    refocusStart = event.detail === 0 && !hike && !group;
    if (hike) finishHike();
    else if (group) chooseTab(2);
    else launch('solo');
  };
  const mountainButton = panel.querySelector('#viewMountain');
  mountainButton.classList.add('storybook-sign');
  const mapBtnText = isVillage => isVillage ? (hike ? '산책 경로 지도 보기' : '코스 지도 보기') : (mountain.name + ' 지도 보기');
  mountainButton.innerHTML = '<span class="storybook-face" aria-hidden="true"></span><span class="storybook-sign-label">' +
    escapeHtml(mapBtnText(prevIsVillage)) + '</span>';
  mountainButton.onclick = () => chooseTab(1);
  bindMountain(() => {
    const nextIsVillage = mountain.kind === 'village';
    const signLabel = mountainButton.querySelector('.storybook-sign-label');
    if (signLabel) signLabel.textContent = mapBtnText(nextIsVillage);
    const actionLabel = panel.querySelector('#actionLabel');
    if (actionLabel && !hike && !group) {
      actionLabel.textContent = nextIsVillage ? '운동 시작' : '산행 시작';
    }
    if (nextIsVillage !== prevIsVillage) {
      const fromWord = prevIsVillage ? '산책' : '산행';
      const toWord = nextIsVillage ? '산책' : '산행';
      const nextSuffix = hike ? (nextIsVillage ? ' 기록 중' : ' 중') : ' 준비';
      prevIsVillage = nextIsVillage;
      const heading = panel.querySelector('#hikeHeading');
      if (heading) {
        heading.innerHTML = '<span class="mode-word-slot"><span class="mode-word-out" aria-hidden="true">' +
          fromWord + '</span><span class="mode-word-in">' + toWord + '</span></span>' + nextSuffix;
      }
    }
  });
  updateStats();
}

function updateStats() {
  if (document.body.classList.contains('departed')) return;
  const elapsed = document.getElementById('elapsed');
  if (!elapsed) return;
  elapsed.textContent = formatElapsed(hike ? active.elapsedMs + performance.now() - startedUpdate : 0);
  document.getElementById('distance').textContent = formatDistance(active?.meters || 0);
  const state = document.getElementById('recordState');
  state.hidden = !hike;
  state.textContent = group ? group.gps ? '내 휴대폰이 GPS 기록 중' : '동행 휴대폰의 위치를 수신 중'
    : active?.points ? 'GPS 경로 기록 중' : 'GPS 신호를 기다리는 중';
}

function startEcho() {
  cancelAnimationFrame(echoFrame);
  echoReady = false;
  const begin = performance.now();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const frame = now => {
    if (!hike || document.body.classList.contains('departed')) return;
    const progress = Math.min(1, (now-begin)/3000);
    const spin = panel.querySelector('.hike-control.running .globe-axis')?.getAnimations()[0];
    if (!reduced) spin?.updatePlaybackRate(progress < 1 ? 1+13*progress : 1);
    if (progress < 1) echoFrame = requestAnimationFrame(frame);
    else {
      echoReady = true;
      const label = panel.querySelector('.hike-control.running small');
      if (label) {
        label.textContent = 'Echo';
        label.classList.add('echo-lit');
      }
    }
  };
  echoFrame = requestAnimationFrame(frame);
}

function mapShell(isHistoryView = false) {
  const baseLabelMap = {terrain: '등고선', hybrid: '위성', storybook: '동화'};
  return '<section class="map-card" aria-label="경로 지도"><div class="map-frame">' +
    '<div class="flight-badge" id="flightBadge" hidden></div>' +
    '<canvas aria-label="지도와 기록 경로"></canvas><div class="map-tools" aria-label="지도 조작">' +
    (isHistoryView ? '<button id="replayIntro" class="intro-btn">지구본 비행</button>' : '') +
    (isHistoryView ? '<button id="cycleParkBase" class="' + (parkBaseMode !== 'storybook' ? 'mode-on' : '') + '">' + (baseLabelMap[parkBaseMode] || '등고선') + '</button>' : '') +
    '<button id="toggle3D" class="mode-on">3D 뷰</button>' +
    '<button id="toggleSnap" class="mode-on">GPS 보정</button>' +
    (isHistoryView ? '<button id="toggleStamps" class="stamp-on">스탬프</button>' : '') +
    '<button id="zoomIn" aria-label="확대">+</button><button id="zoomOut" aria-label="축소">−</button>' +
    (!isHistoryView ? '<button id="fitMountain">전체</button>' : '') +
    '<button id="fitRoute">' + (isHistoryView ? '맞춤' : '기록 경로') + '</button></div></div>' +
    '</section><div class="map-note" role="group" aria-label="지도 범례"><span class="trail-key">3D 등산로</span>' +
    '<span class="route-key">도로 보정 꽃길</span><span class="raw-key">원본 GPS</span>' +
    '<small id="mapSource"></small></div>';
}

function requestMountainWalks(item) {
  if (!item || item.kind === 'village') return;
  if (mountainWalkCache.has(item.name)) {
    mapView?.setWalkedPoints(mountainWalkCache.get(item.name));
  } else if (bridge) {
    send('mountainWalks', {mountain: item.name});
  }
}

function attachMap(item, autoFitRoute = false) {
  const canvas = panel.querySelector('canvas');
  const relaySummary = panel.querySelector('#historySummary');
  mapView = new TrekkingMap(canvas, panel.querySelector('#mapSource'), panel.querySelector('#flightBadge'), info => {
    if (!relaySummary || !selected) return;
    const rawKm = formatDistance(info.rawMeters || selected.meters);
    const snapKm = formatDistance(info.meters || selected.meters);
    relaySummary.textContent = info.snapped
      ? selected.mountain + ' · 도로 보정 ' + snapKm + ' (원본 GPS ' + rawKm + ') · ' + selected.points + '개 위치'
      : selected.mountain + ' · 원본 GPS ' + rawKm + ' (보정 해제) · ' + selected.points + '개 위치';
  });
  mapView.parkBaseMode = parkBaseMode;
  mapView.showAllTrails = parkAllTrails;
  mapView.autoFitPending = autoFitRoute;
  mapView.recordMeta = selected || active;
  mapView.allowLocation = !selected && tab === 1;
  const courseLoaded = mapView.select(item);
  requestMountainWalks(item);
  mapView.setRoute(route, autoFitRoute, selected || active);

  const replayBtn = panel.querySelector('#replayIntro');
  if (replayBtn) replayBtn.onclick = () => mapView.playIntro(true);

  const cycleBaseBtn = panel.querySelector('#cycleParkBase');
  if (cycleBaseBtn) {
    const order = ['terrain', 'hybrid', 'storybook'];
    const labels = {terrain: '등고선', hybrid: '위성', storybook: '동화'};
    cycleBaseBtn.onclick = () => {
      const next = order[(order.indexOf(parkBaseMode) + 1) % order.length];
      parkBaseMode = next;
      if (next !== 'storybook') lastRealParkMode = next;
      mapView.setParkBaseMode(next);
      cycleBaseBtn.textContent = labels[next];
      cycleBaseBtn.classList.toggle('mode-on', next !== 'storybook');
      panel.querySelectorAll('[data-park-base]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.parkBase === parkBaseMode);
      });
    };
  }

  const btn3D = panel.querySelector('#toggle3D');
  if (btn3D) {
    btn3D.onclick = () => {
      const on = mapView.toggle3D();
      btn3D.textContent = on ? '3D 뷰' : '2D 평면';
      btn3D.classList.toggle('mode-on', on);
    };
  }

  const snapBtn = panel.querySelector('#toggleSnap');
  if (snapBtn) {
    snapBtn.onclick = () => {
      const on = mapView.toggleGpsSnap();
      snapBtn.textContent = on ? 'GPS 보정' : '원본 GPS';
      snapBtn.classList.toggle('mode-on', on);
    };
  }

  const stampBtn = panel.querySelector('#toggleStamps');
  if (stampBtn) {
    stampBtn.onclick = () => {
      mapView.showStamps = !mapView.showStamps;
      mapView.staticViewKey = '';
      stampBtn.classList.toggle('stamp-on', mapView.showStamps);
      mapView.draw();
    };
  }
  panel.querySelector('#zoomIn').onclick = () => mapView.scaleAt(canvas.clientWidth/2, canvas.clientHeight/2, 1.5);
  panel.querySelector('#zoomOut').onclick = () => mapView.scaleAt(canvas.clientWidth/2, canvas.clientHeight/2, 1/1.5);
  const fitMtn = panel.querySelector('#fitMountain');
  if (fitMtn) {
    fitMtn.onclick = () => {
      if (mapView.fit()) mapView.flashBadge('전체 코스 보기로 맞췄어요', 1600);
    };
  }
  panel.querySelector('#fitRoute').onclick = () => {
    const result = mapView.fitRoute();
    const courseLabel = mapView.mountain?.kind === 'village' ? '산책 모드' : (mapView.mountain?.name || '이 코스');
    if (result === 'active') {
      mapView.flashBadge(selected ? '기록 경로에 화면을 맞췄어요' : '현재 기록 중인 경로로 맞췄어요', 1800);
    } else if (result === 'walked') {
      mapView.flashBadge(courseLabel + '에서 걸었던 기록 구간으로 맞췄어요', 2200);
    } else if (hike) {
      mapView.flashBadge('아직 수신된 GPS 위치가 없어요 · 잠시 후 다시 눌러 주세요', 2500);
    } else {
      mapView.flashBadge('아직 ' + courseLabel + '에 저장된 기록 경로가 없어요 · 전체 기록은 [기록] 탭', 2600);
    }
  };
  requestRoute();
  mapView.setRoute(route, autoFitRoute, selected || active);
  if (playIntroNext && route.length) {
    playIntroNext = false;
    mapView.playIntro(false);
  }
  return courseLoaded;
}

function parkMapBarHtml(showAllTrailsBadge = true) {
  parkAllTrails = true;
  const leftItem = showAllTrailsBadge
    ? '<button type="button" id="checkAllTrails" class="park-trail-check checked" aria-pressed="true" disabled>✓ 전체 등산로</button>'
    : '<span class="park-trail-check checked" aria-hidden="true">배경 지도</span>';
  return '<div class="park-map-bar" id="parkMapBar" role="group" aria-label="등산로 및 배경 지도 설정">' +
    leftItem +
    '<div class="park-base-switch" role="group" aria-label="배경 지도 종류">' +
    '<button type="button" data-park-base="terrain" class="' + (parkBaseMode === 'terrain' ? 'active' : '') + '">등고선</button>' +
    '<button type="button" data-park-base="hybrid" class="' + (parkBaseMode === 'hybrid' ? 'active' : '') + '">위성</button>' +
    '<button type="button" data-park-base="storybook" class="' + (parkBaseMode === 'storybook' ? 'active' : '') + '">동화</button>' +
    '</div></div>';
}

function bindMapBaseBar() {
  const labels = {terrain: '등고선', hybrid: '위성', storybook: '동화'};
  const syncBarUi = () => {
    parkAllTrails = true;
    const chk = panel.querySelector('#checkAllTrails');
    if (chk) {
      chk.classList.add('checked');
      chk.setAttribute('aria-pressed', 'true');
      chk.textContent = '✓ 전체 등산로';
      chk.disabled = true;
    }
    panel.querySelectorAll('[data-park-base]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.parkBase === parkBaseMode);
    });
    const cycleBtn = panel.querySelector('#cycleParkBase');
    if (cycleBtn) {
      cycleBtn.textContent = labels[parkBaseMode] || '등고선';
      cycleBtn.classList.toggle('mode-on', parkBaseMode !== 'storybook');
    }
  };
  mapView?.setShowAllTrails(true);
  panel.querySelectorAll('[data-park-base]').forEach(btn => {
    btn.onclick = () => {
      const mode = btn.dataset.parkBase;
      parkBaseMode = mode;
      if (mode !== 'storybook') lastRealParkMode = mode;
      mapView?.setParkBaseMode(mode);
      syncBarUi();
    };
  });
  syncBarUi();
}

function bindTrailPreview(view) {
  const destinationPicker = panel.querySelector('#previewDestination');
  const trailPicker = panel.querySelector('#previewTrail');
  const trailOptions = trailPicker.querySelector('.trail-options');
  const trailSummary = trailPicker.querySelector('summary');
  const replay = panel.querySelector('#previewCourse');
  const details = panel.querySelector('#previewDetails');
  let selectedTrail = null;

  const showSelection = () => {
    const trail = selectedTrail;
    view.clearCoursePreview();
    replay.disabled = trail?.status !== 'ready';
    details.replaceChildren();
    if (!trail) {
      view.fit();
      return;
    }
    renderTrailDetails(details, trail, destinationPicker.value);
    if (trail.status === 'ready') view.playCoursePreview(trail, destinationPicker.value);
    else view.fit();
  };
  const showTrails = () => {
    selectedTrail = null;
    trailOptions.replaceChildren();
    const displayedTrails = view.trailPreviews.filter(trail =>
      !destinationPicker.value || trail.destinations.has(destinationPicker.value));
    trailSummary.textContent = displayedTrails.length ? '등산로 선택 (' + displayedTrails.length + ')' : '경로 데이터 없음';
    trailPicker.open = false;
    for (const trail of displayedTrails) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.trail = trail.id;
      appendTrailName(button, trail, destinationPicker.value);
      if (trail.officialName || trail.status !== 'ready') {
        const official = document.createElement('small');
        const tag = trail.status === 'pending' ? '미리보기 준비 중' : trail.status !== 'ready' ? '경로 데이터 없음' : '';
        official.textContent = [trail.officialName, tag].filter(Boolean).join(' · ');
        button.append(official);
      }
      button.onclick = () => {
        selectedTrail = trail;
        trailSummary.replaceChildren();
        appendTrailName(trailSummary, trail, destinationPicker.value);
        trailPicker.open = false;
        trailSummary.focus();
        showSelection();
      };
      trailOptions.append(button);
    }
    showSelection();
  };
  destinationPicker.onchange = () => {
    showTrails();
    trailPicker.open = trailOptions.childElementCount > 0;
  };
  replay.onclick = showSelection;

  return async (course, loading) => {
    destinationPicker.replaceChildren(new Option('목적지 불러오는 중', ''));
    trailSummary.textContent = '등산로 불러오는 중';
    trailOptions.replaceChildren();
    trailPicker.open = false;
    selectedTrail = null;
    destinationPicker.disabled = replay.disabled = true;
    details.replaceChildren();
    await loading;
    if (mapView !== view || view.mountain !== course) return;
    const places = new Map();
    for (const trail of view.trailPreviews) {
      for (const [id, place] of trail.destinations) places.set(id, place);
    }
    destinationPicker.replaceChildren(new Option('모든 목적지', ''),
      ...[...places.values()].map(place => new Option(place.name +
        (trailPlaceTypes[place.type] ? ' · ' + trailPlaceTypes[place.type] : ''), place.id)));
    destinationPicker.disabled = places.size === 0;
    showTrails();
  };
}

function appendTrailName(container, trail, selectedPlace) {
  const stops = trailPreviewStops(trail, selectedPlace);
  if (!stops.some(stop => stop.name)) {
    container.append(trail.name);
    return;
  }
  stops.forEach((stop, index) => {
    if (index) container.append(' → ');
    const name = stop.shortName || stop.name || stop.role + ' 지점';
    if (stop.isDestination) {
      const emphasis = document.createElement('strong');
      emphasis.textContent = name;
      container.append(emphasis);
    } else container.append(name);
  });
}

function trailDistance(points, end) {
  let meters = 0;
  for (let i = 1; i <= end; i++) {
    const [lon, lat] = points[i];
    const [previousLon, previousLat] = points[i - 1];
    const cosLat = Math.cos((lat + previousLat) * Math.PI / 360);
    meters += Math.hypot((lon - previousLon) * cosLat, lat - previousLat) * 111195;
  }
  return meters;
}

function trailDuration(totalMinutes) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return [hours && hours + '시간', minutes && minutes + '분'].filter(Boolean).join(' ');
}

function renderTrailDetails(details, trail, selectedPlace) {
  const stops = trailPreviewStops(trail, selectedPlace);
  const heading = document.createElement('h3');
  appendTrailName(heading, trail, selectedPlace);
  details.append(heading);
  if (trail.officialName) {
    const official = document.createElement('p');
    official.textContent = '공식 탐방코스 · ' + trail.officialName;
    details.append(official);
  }
  const kindLabels = {loop:'순환', outAndBack:'왕복', through:'종주', oneWay:'편도'};
  const stats = [kindLabels[trail.kind || 'oneWay']].filter(Boolean);
  if (trail.distanceMeters > 0) stats.push('전체 ' + formatDistance(trail.distanceMeters));
  else if (trail.status === 'ready') {
    stats.push('전체 지도 거리 ' + formatDistance(trailDistance(trail.points, trail.points.length - 1)));
  }
  if (trail.durationMinutes > 0) stats.push('전체 약 ' + trailDuration(trail.durationMinutes));
  if (trail.difficulty) stats.push('난이도 ' + trail.difficulty);
  if (Number.isFinite(trail.ascentMeters)) stats.push('누적 상승 ' + trail.ascentMeters + ' m');
  if (trail.status === 'ready' && trail.points.every(point => Number.isFinite(point[2]))) {
    let low = Infinity, high = -Infinity;
    for (const point of trail.points) {
      low = Math.min(low, point[2]);
      high = Math.max(high, point[2]);
    }
    stats.push('경로 고도 ' + Math.round(low) + '–' + Math.round(high) + ' m');
  }
  const destination = trail.destinations.get(selectedPlace) || trail.destination;
  if (Number.isFinite(destination?.elevationMeters)) stats.push(destination.name + ' 해발 ' + destination.elevationMeters + ' m');
  if (destination) {
    const arrival = [];
    const end = trail.points.length - 1;
    if (destination.arrivalMeters > 0) arrival.push(formatDistance(destination.arrivalMeters));
    else if (trail.status === 'ready' && destination.pointIndex > 0) {
      const sameExtent = destination.pointIndex === end && trail.distanceMeters > 0;
      arrival.push(sameExtent ? formatDistance(trail.distanceMeters) :
        '지도 거리 ' + formatDistance(trailDistance(trail.points, destination.pointIndex)));
    }
    const minutes = destination.arrivalMinutes ?? (destination.pointIndex === end && end > 0 ? trail.durationMinutes : undefined);
    if (minutes > 0) arrival.push('약 ' + trailDuration(minutes));
    if (arrival.length) {
      const summary = document.createElement('p');
      summary.textContent = destination.name + '까지 · ' + arrival.join(' · ');
      details.append(summary);
    }
  }

  if (trail.status !== 'ready') {
    const message = document.createElement('p');
    message.textContent = trail.status === 'pending' ? '미리보기 준비 중' : '경로 데이터 없음';
    details.append(message);
  }
  if (stats.length) {
    const summary = document.createElement('p');
    summary.textContent = stats.join(' · ');
    details.append(summary);
  }
  if (trail.sourceText) {
    const source = document.createElement('p');
    source.textContent = trail.sourceText;
    details.append(source);
  }
  if (stops.length) {
    const list = document.createElement(trail.status === 'ready' ? 'ol' : 'ul');
    for (const stop of stops) {
      const item = document.createElement('li');
      item.textContent = stop.role + (stop.name ? ' · ' + stop.name : '');
      list.append(item);
    }
    details.append(list);
  }
}

function showMap() {
  const liveVillage = Boolean((hike || group) && mountain.kind === 'village');
  const displayCourse = liveVillage ? mountain : (mountain.kind !== 'village' ? mountain : mapCourse);
  if (displayCourse.kind !== 'village') mapCourse = displayCourse;
  const canPreview = !hike && !group && !liveVillage;
  panel.innerHTML = panelHeading('코스 지도') +
    mountainPicker(Boolean(hike || group), '', {includeVillage: liveVillage, current: displayCourse}) +
    parkMapBarHtml(!liveVillage) +
    (canPreview ? '<div class="trail-preview-tools">' +
      '<label class="mountain-picker">목적지 <select id="previewDestination" disabled></select></label>' +
      '<button type="button" id="previewCourse" disabled>다시 재생</button>' +
      '<details id="previewTrail"><summary>등산로 선택</summary><div class="trail-options"></div></details></div>' : '') +
    mapShell(false) +
    (canPreview ? '<div id="previewDetails" class="trail-preview-details" aria-live="polite"></div>' : '');
  const courseLoaded = attachMap(displayCourse);
  const loadPreviewOptions = canPreview ? bindTrailPreview(mapView) : () => {};
  loadPreviewOptions(displayCourse, courseLoaded);
  bindMapBaseBar();

  bindMountain(chosen => {
    mapView.walkedPoints = [];
    loadPreviewOptions(chosen, mapView.select(chosen));
    requestMountainWalks(chosen);
  }, {syncHome: false});
}

function groupPolicyLabel(code) {
  if (code === 'time5m') return '5분 고정 순환';
  if (code === 'battery') return '배터리 잔량 최우선';
  return '5분 · 배터리 잔량 기준';
}

function groupPolicyPickerHtml() {
  const opts = [
    ['hybrid', '5분 · 배터리 잔량 기준'],
    ['time5m', '5분 고정 순환'],
    ['battery', '배터리 잔량 최우선']
  ];
  return '<label class="mountain-picker group-policy-picker">교대 기준 <select id="groupPolicy">' +
    opts.map(([val, label]) => '<option value="' + val + '"' + (groupPolicy === val ? ' selected' : '') + '>' + label + '</option>').join('') +
    '</select></label>';
}

function showGroup() {
  if (group) {
    const myBattText = group.myBattery > 0 ? ' · 내 배터리 ' + group.myBattery + '%' : '';
    const turnBattText = group.turnBattery > 0 ? ' (배터리 ' + group.turnBattery + '%)' : '';
    const mins = group.turnMinutes || 5;
    const roomBadge = group.host && group.roomTag ? '방 번호 <b>#' + group.roomTag + '</b> · ' : '';
    panel.innerHTML = panelHeading('동행') + '<article class="app-card"><strong>' + mountainLabel(mountain) + '</strong>' +
      (group.host ? '<p>' + roomBadge + '동행 코드 <b class="pin">' + group.code + '</b></p>' : '') +
      (group.host && !group.running
        ? '<p style="font-size:13px;opacity:.94">📡 주변 참가자 휴대폰에 <b>' + (group.roomTag ? '방 #' + group.roomTag : '방장 신호') +
          '</b> 블루투스 신호를 보내는 중입니다.</p>'
        : '') +
      '<p>' + (group.host || group.ready ? '방장 포함 ' + group.members + ' / ' + (group.capacity || 8) + '대' : '방장 연결 중') + myBattText + '</p>' +
      (!group.host && group.myNumber ? '<p>내 참가 번호 #' + group.myNumber + '</p>' : '') +
      (group.host ? (group.roster || []).map(member => '<p>참가자 #' + member.number + ' ' + escapeHtml(member.name || '') +
        ' <button type="button" data-kick="' + escapeHtml(member.id) + '">강퇴</button></p>').join('') : '') +
      '<p>교대 정책: <b>' + groupPolicyLabel(group.policy) + '</b> (' + mins + '분 주기)</p>' +
      (group.running ? '<p>' + group.turn + '번 단말기 차례' + turnBattText + ' · ' +
        (group.gps ? '이 휴대폰이 GPS 기록 중' : '공통 경로 수신 중') + '</p>' : '') +
      '<p style="font-size:12.5px;opacity:.9">블루투스 거리가 멀어지면 동행만 중단되고, 내 GPS 기록은 지도에 계속 매핑됩니다.</p></article>' +
      '<div class="app-actions">' +
      (group.host && !group.running && group.members > 1 && group.prepared === group.members - 1 ? '<button data-group-command id="startTogether">동행 시작</button>' : '') +
      (!group.host && group.ready && !group.confirmed && !group.running ? '<button id="readyTogether">준비 완료</button>' : '') +
      (!group.running && group.host ? '<p>참가자 준비 완료 ' + group.prepared + '명</p>' : '') +
      (!group.running && group.confirmed ? '<p>방장의 시작을 기다리는 중</p>' : '') +
      (group.running && group.host ? '<p>기록 시작을 확인한 참가자 ' + group.started + '명</p>' : '') +
      (group.running ? '<button id="sharedMap">공통 경로 보기</button>' : '') +
      '<button data-group-command id="endTogether">' + (group.running ? (group.host ? '모두의 기록 종료' : '내 기록 종료') : '동행 연결 닫기') + '</button></div>';
    panel.querySelectorAll('[data-kick]').forEach(button => {
      button.onclick = () => {
        const member = group?.roster?.find(item => item.id === button.dataset.kick);
        if (!group?.host || !member) return;
        const dialog = document.createElement('dialog');
        dialog.innerHTML = '<p></p><form method="dialog"><button value="cancel">취소</button><button value="kick">강퇴</button></form>';
        dialog.querySelector('p').textContent = '참가자 #' + member.number + ' ' + (member.name || '') + '님을 동행에서 내보낼까요?';
        dialog.onclose = () => {
          dialog.remove();
          if (dialog.returnValue === 'kick' && group?.host && group.roster.some(item => item.id === member.id)) {
            send('kickMember', {id:member.id});
          }
        };
        document.body.appendChild(dialog);
        dialog.showModal();
      };
    });
    const ready = panel.querySelector('#readyTogether');
    if (ready) ready.onclick = () => send('beginGroup');
    const start = panel.querySelector('#startTogether');
    if (start) start.onclick = () => {
      if (send('beginGroup')) { pending = 'begin'; lockActions(); }
    };
    const sharedMap = panel.querySelector('#sharedMap');
    if (sharedMap) sharedMap.onclick = () => { prevTabFromLink = 2; chooseTab(1); };
    panel.querySelector('#endTogether').onclick = () => finishHike();
  } else if (hike) {
    panel.innerHTML = panelHeading('동행') +
      '<article class="app-card"><p>현재 내 휴대폰 GPS로 경로 기록이 계속 진행 중이에요.</p>' +
      '<p>지도 탭에서 실시간으로 이어지는 경로를 확인할 수 있으며, 기록을 마친 뒤 새 동행을 시작할 수 있어요.</p>' +
      '<div class="app-actions"><button type="button" id="goLiveMapBtn" class="storybook-group-action"><span class="storybook-face" aria-hidden="true"></span>실시간 지도 보기</button></div></article>';
    panel.querySelector('#goLiveMapBtn').onclick = () => chooseTab(1);
  } else {
    panel.innerHTML = panelHeading('동행') + mountainPicker(false) + groupPolicyPickerHtml() +
      '<article class="app-card storybook-group-guide">' +
      '<span class="storybook-guide-face storybook-guide-face--left" aria-hidden="true"><span class="storybook-face"></span></span>' +
      '<span class="storybook-guide-face storybook-guide-face--right" aria-hidden="true"><span class="storybook-face"></span></span>' +
      '<p>같은 코스를 고른 참가자끼리 5분 주기·배터리 잔량 기준으로 GPS를 번갈아 맡고 공통 경로를 저장해요.</p>' +
      '<p>방장이 <b>동행 만들기</b>를 누른 뒤 참가자가 <b>동행 참가</b>를 누르면, 별도 페어링 없이 주변 방장 휴대폰(방 번호)을 자동으로 찾아 연결합니다.</p>' +
      '<div class="app-actions"><button data-group-command id="host" class="storybook-group-action"><span class="storybook-face" aria-hidden="true"></span>동행 만들기</button>' +
      '<button data-group-command id="join" class="storybook-group-action"><span class="storybook-face" aria-hidden="true"></span>동행 참가</button>' +
      '<button id="pair" class="storybook-group-action"><span class="storybook-face" aria-hidden="true"></span>Bluetooth 설정</button></div>' +
      '<section id="joinDetails" hidden>' +
      '<div class="join-device-row"><label>방장 기기 <select id="device"></select></label>' +
      '<button type="button" id="rescanDevices" class="rescan-btn">다시 찾기</button></div>' +
      '<small id="scanStateNote" class="scan-state-note"></small>' +
      '<label>동행 코드 <input id="pin" type="text" inputmode="numeric" maxlength="6" placeholder="6자리 숫자" autocomplete="off"></label>' +
      '<button data-group-command id="connect">연결</button></section></article>';
    bindMountain(() => {});
    const policySelect = panel.querySelector('#groupPolicy');
    if (policySelect) policySelect.onchange = e => { groupPolicy = e.target.value; };
    const syncSelectedHostCourse = () => {
      const opt = panel.querySelector('#device')?.selectedOptions?.[0];
      const hostMtn = opt?.dataset?.mountain;
      if (!hostMtn) return;
      const idx = mountains.findIndex(m => m.name === hostMtn);
      if (idx >= 0) {
        mountain = mountains[idx];
        if (mountain.kind !== 'village') mapCourse = mountain;
        const mSel = panel.querySelector('#mountain');
        if (mSel) mSel.value = String(idx);
      }
    };
    const beginHostScan = () => {
      const details = panel.querySelector('#joinDetails');
      const select = panel.querySelector('#device');
      const noteEl = panel.querySelector('#scanStateNote');
      if (details && details.hidden) {
        select.replaceChildren(new Option('주변 방장 휴대폰 검색 중...', ''));
        details.hidden = false;
        updateBackButton();
      }
      if (noteEl) noteEl.textContent = '주변 방장 휴대폰 신호를 검색하고 있어요...';
      send('devices');
    };
    panel.querySelector('#host').onclick = () => launch('host', {policy: groupPolicy});
    panel.querySelector('#join').onclick = beginHostScan;
    panel.querySelector('#rescanDevices').onclick = beginHostScan;
    panel.querySelector('#device').onchange = syncSelectedHostCourse;
    panel.querySelector('#pair').onclick = () => send('bluetoothSettings');
    panel.querySelector('#connect').onclick = () => {
      syncSelectedHostCourse();
      const pin = panel.querySelector('#pin').value.trim();
      const address = panel.querySelector('#device').value;
      if (!/^[0-9]{6}$/.test(pin) || !address) {
        updateStatus('방장 기기와 6자리 동행 코드를 확인해 주세요.');
        return;
      }
      launch('join', {pin, address, mountain: mountain.name, policy: groupPolicy});
    };
  }
}

function showDevices(data) {
  const details = panel.querySelector('#joinDetails');
  if (!details) return;
  const select = details.querySelector('#device');
  const noteEl = details.querySelector('#scanStateNote');
  const rescanBtn = details.querySelector('#rescanDevices');
  const connectBtn = details.querySelector('#connect');
  if (!data.enabled) {
    details.hidden = false;
    select.replaceChildren(new Option('Bluetooth가 꺼져 있어요', ''));
    if (connectBtn) connectBtn.disabled = true;
    if (rescanBtn) rescanBtn.textContent = '다시 찾기';
    if (noteEl) noteEl.textContent = '휴대폰의 Bluetooth를 켠 뒤 [다시 찾기]를 눌러 주세요.';
    updateStatus('휴대폰의 Bluetooth를 켠 뒤 다시 시도해 주세요.');
    updateBackButton();
    return;
  }

  const wasHidden = details.hidden;
  const prevAddress = select.value;
  const list = Array.isArray(data.devices) ? data.devices : [];
  details.hidden = false;

  if (rescanBtn) rescanBtn.textContent = data.scanning ? '검색 중...' : '다시 찾기';

  if (!list.length) {
    select.replaceChildren(new Option(data.scanning ? '주변 방장 휴대폰 검색 중...' : '발견된 방장 기기가 없어요', ''));
    if (connectBtn) connectBtn.disabled = true;
    if (noteEl) {
      noteEl.textContent = data.scanning
        ? '주변 방장 신호를 찾고 있어요... 방장 폰에서 [동행 만들기] 화면을 열어 두세요.'
        : '방장 기기를 찾지 못했어요. 방장 폰이 [동행 만들기] 대기 화면인지 확인 후 [다시 찾기]를 눌러 주세요.';
    }
    updateStatus();
    updateBackButton();
    return;
  }

  const opts = list.map(device => {
    const opt = new Option(device.name, device.address);
    if (device.mountain) opt.dataset.mountain = device.mountain;
    if (device.beacon) opt.dataset.beacon = '1';
    return opt;
  });
  select.replaceChildren(...opts);
  if (prevAddress && list.some(d => d.address === prevAddress)) {
    select.value = prevAddress;
  }

  const chosenOpt = select.selectedOptions?.[0];
  if (chosenOpt?.dataset?.mountain) {
    const idx = mountains.findIndex(m => m.name === chosenOpt.dataset.mountain);
    if (idx >= 0) {
      mountain = mountains[idx];
      if (mountain.kind !== 'village') mapCourse = mountain;
      const mSel = panel.querySelector('#mountain');
      if (mSel) mSel.value = String(idx);
    }
  }

  if (connectBtn) connectBtn.disabled = Boolean(pending);
  const beaconCount = list.filter(d => d.beacon).length;
  if (noteEl) {
    if (beaconCount > 0) {
      noteEl.textContent = '🟢 주변 에코 트레킹 방 ' + beaconCount + '개를 찾았어요! 방 번호 확인 후 6자리 코드를 입력하세요.';
    } else if (data.scanning) {
      noteEl.textContent = '계속 검색 중... 방장 폰이 [동행 만들기] 대기 화면이면 초록색 [방 #번호]로 바로 나타납니다.';
    } else {
      noteEl.textContent = '목록에서 방장 휴대폰을 선택하거나 [다시 찾기]를 눌러 다시 검색하세요.';
    }
  }
  updateStatus();
  updateBackButton();
  if (wasHidden && document.activeElement !== details.querySelector('#pin')) {
    details.querySelector('#pin')?.focus();
  }
}

function showHistory() {
  if (selected) {
    const targetMtn = mountains.find(item => item.name === selected.mountain) || mountains[0];
    panel.innerHTML = panelHeading('산행 경로', '← 기록 목록') +
      '<p class="relay" id="historySummary">' + escapeHtml(selected.mountain) + ' · ' + formatDistance(selected.meters) + ' · ' +
      selected.points + '개 위치</p>' +
      parkMapBarHtml(targetMtn.kind !== 'village') +
      mapShell(true);
    attachMap(targetMtn, true);
    bindMapBaseBar();
    return;
  }
  const cloudBar = cloud.loggedIn
    ? '<div class="cloud-banner"><span>☁ <b>' + escapeHtml(cloud.email) + '</b> · 클라우드 백업 <b>' +
      (cloud.syncedLocal || 0) + '/' + (cloud.totalLocal ?? history.length) + '건</b> · ' + keepAliveLabel() + '</span>' +
      '<div class="cloud-banner-actions"><button type="button" id="syncNowBtn">지금 동기화</button>' +
      '<button type="button" id="historyLogoutBtn" class="secondary">로그아웃</button></div></div>'
    : '<button type="button" id="loginFromHistoryBtn">로그인 · 복구</button>';
  panel.innerHTML = panelHeading('기록') +
    cloudBar + '<section id="historyList" class="history-list" tabindex="0" aria-label="산행 기록 목록"></section>';
  const syncNowBtn = panel.querySelector('#syncNowBtn');
  if (syncNowBtn) {
    syncNowBtn.onclick = () => {
      syncNowBtn.disabled = true;
      syncNowBtn.textContent = '동기화 중...';
      send('cloudSync', {forceAll: true});
    };
  }
  const historyLogoutBtn = panel.querySelector('#historyLogoutBtn');
  if (historyLogoutBtn) historyLogoutBtn.onclick = () => requestSignOut(false);
  const loginBtn = panel.querySelector('#loginFromHistoryBtn');
  if (loginBtn) loginBtn.onclick = () => openAccountModal('login');
  const list = panel.querySelector('#historyList');
  if (!history.length) {
    list.innerHTML = '<article>아직 완료한 기록이 없습니다.' +
      (!cloud.loggedIn ? ' 이전 휴대폰에서 기록하셨다면 위의 [로그인 · 복구]를 눌러 불러오세요.' : '') + '</article>';
    return;
  }
  for (const record of history) {
    const row = document.createElement('button');
    row.className = 'history-entry';
    const title = document.createElement('b');
    title.textContent = record.mountain + (record.status === 'interrupted' ? ' · 중단됨' : '');
    if (record.synced) {
      const badge = document.createElement('small');
      badge.className = 'sync-pill';
      badge.textContent = '☁ 백업됨';
      title.append(badge);
    }
    const detail = document.createElement('span');
    detail.textContent = new Date(record.started).toLocaleDateString('ko-KR') + ' · ' +
      formatElapsed(record.elapsedMs) + ' · ' + formatDistance(record.meters) + ' · ' + record.points + '개 위치';
    row.append(title, detail);
    row.onclick = () => {
      historyScrollTop = list.scrollTop;
      selected = record;
      playIntroNext = true;
      show();
    };
    list.append(row);
  }
  if (hasMore) {
    const more = document.createElement('button');
    more.className = 'history-load-more';
    more.textContent = '이전 기록 더 보기';
    more.onclick = () => {
      if (!more.disabled && send('history', {before: history.at(-1).id})) more.disabled = true;
    };
    list.append(more);
  }
  list.scrollTop = historyScrollTop;
  list.addEventListener('scroll', () => {
    if (!list.isConnected) return;
    historyScrollTop = list.scrollTop;
    const more = list.querySelector('.history-load-more');
    const distanceToEnd = list.scrollHeight - list.clientHeight - historyScrollTop;
    if (more && !more.disabled && distanceToEnd < 56) more.click();
  }, {passive: true});
}

show();
setTimeout(() => {
  if (document.body.classList.contains('auth-checking')) syncAuthGate();
}, 350);
setInterval(updateStats, 1000);
