const panel = document.getElementById('panel');
const tabs = document.getElementById('tabs');
const notice = document.getElementById('notice');
const backNav = document.getElementById('backNav');
const accountBtn = document.getElementById('accountBtn');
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
let pending = null;
let lastWalk = null;
let echoReady = false;
let echoFrame = 0;
let startedUpdate = 0;
let mountain = mountains[0];
let bridge = null;
let mapView = null;
let route = [];
let routeId = 0;
let fetchingRoute = false;
let history = [];
let hasMore = false;
let selected = null;
let waitingForFarewell = null;
let playIntroNext = false;
let prevTabFromLink = null;
let lastHomeBackAt = 0;
let homeBackTimer = 0;
let cloud = {configured: false, loggedIn: false, email: '', totalLocal: 0, syncedLocal: 0, lastSyncMs: 0, lastSyncNote: ''};
let authMode = 'login';
let authBusy = false;
let authBanner = null;
let draftEmail = '';

function escapeHtml(text) {
  return String(text || '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}

if (backNav) backNav.onclick = () => navigateBack(false);
if (accountBtn) accountBtn.onclick = () => openAccountModal();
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
  bridge.postMessage(JSON.stringify({kind, ...fields}));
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
  if (pending || !send('stop')) return;
  pending = leaving ? 'leave' : 'stop';
  lockActions();
}

function receive(data) {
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
    case 'devices': showDevices(data); break;
    case 'authResult': applyAuthResult(data); break;
    case 'back': navigateBack(true); break;
  }
}

function updateCloudChip() {
  if (!accountBtn) return;
  if (cloud.loggedIn) {
    accountBtn.textContent = '☁ 백업됨';
    accountBtn.classList.add('cloud-on');
  } else {
    accountBtn.textContent = '계정 · 복구';
    accountBtn.classList.remove('cloud-on');
  }
  requestAnimationFrame(alignBackButton);
}

function openAccountModal(initialMode) {
  const accountModal = getAccountModal();
  if (initialMode) authMode = initialMode;
  authBanner = null;
  renderAccountModal();
  if (!accountModal.open) accountModal.showModal();
}

function renderAccountModal() {
  const accountModal = getAccountModal();
  const fbHtml = authBanner
    ? '<div class="auth-feedback ' + (authBanner.ok ? 'ok' : 'err') + '">' + escapeHtml(authBanner.text) + '</div>'
    : '';
  if (cloud.loggedIn) {
    const syncTimeText = cloud.lastSyncMs
      ? new Date(cloud.lastSyncMs).toLocaleString('ko-KR', {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit'})
      : '방금';
    const recStatus = cloud.recoverySaved
      ? '등록됨 (' + escapeHtml(cloud.recoveryName || '본인 확인 완료') + ')'
      : '미등록 · 등록해 두면 이메일을 잊어도 찾을 수 있어요';
    accountModal.innerHTML =
      '<h2 id="accountTitle">☁ 클라우드 자동 백업 켜짐</h2>' +
      '<p><b>' + escapeHtml(cloud.email) + '</b> 계정으로 연결되어 있습니다.<br>' +
      '휴대폰을 바꾸더라도 이 계정으로 로그인하면 내 모든 산책·등산 기록이 자동으로 복구됩니다.</p>' +
      '<div class="auth-feedback ok">백업 상태: 이 기기 기록 <b>' + (cloud.totalLocal || 0) + '건</b> 중 <b>' +
      (cloud.syncedLocal || 0) + '건</b> 보관됨 · 최근 확인 ' + escapeHtml(syncTimeText) +
      '<br><small style="color:#d6efe0">절전 방지(3일 주기 자동 점검) 작동 중</small></div>' +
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
    accountModal.querySelector('#modalClose').onclick = () => accountModal.close();
    accountModal.querySelector('#modalSignOut').onclick = () => {
      authBusy = true; authBanner = null; renderAccountModal(); send('authSignOut');
    };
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

  if (authMode === 'findId') {
    const recentChip = cloud.lastUsedEmail
      ? '<div class="recent-hint-chip"><span>이 기기 최근 계정: <b>' + escapeHtml(cloud.lastUsedEmail) + '</b></span>' +
        '<button type="button" id="useRecentEmailBtn">바로 입력</button></div>'
      : '';
    accountModal.innerHTML =
      '<h2 id="accountTitle">가입 아이디(이메일) 찾기</h2>' +
      '<p>가입하실 때(또는 계정 설정에서) 등록한 <b>이름(별명)</b>과 <b>휴대폰 번호</b>로 가입 이메일 힌트를 찾습니다.</p>' +
      recentChip + fbHtml +
      '<div class="auth-fields">' +
      '<input id="findNameInput" type="text" placeholder="등록한 이름 또는 별명">' +
      '<input id="findPhoneInput" type="tel" placeholder="등록한 휴대폰 번호 (예: 010-1234-5678)">' +
      '</div>' +
      '<div class="auth-sublinks">' +
      '<button type="button" class="auth-link-btn" id="backToLoginFromFind">← 로그인으로 돌아가기</button>' +
      '<button type="button" class="auth-link-btn" id="goResetFromFind">비밀번호 찾기 →</button></div>' +
      '<div class="cloud-modal-actions">' +
      '<button type="button" id="modalClose">닫기</button>' +
      '<button type="button" id="findIdSubmitBtn" class="primary"' + (authBusy ? ' disabled' : '') + '>' +
      (authBusy ? '조회 중...' : '가입 이메일 조회') + '</button></div>';
    const useBtn = accountModal.querySelector('#useRecentEmailBtn');
    if (useBtn) {
      useBtn.onclick = () => {
        draftEmail = cloud.lastUsedEmail;
        authMode = 'login';
        authBanner = {ok: true, text: '최근 로그인했던 이메일을 자동으로 채웠어요.'};
        renderAccountModal();
      };
    }
    accountModal.querySelector('#backToLoginFromFind').onclick = () => { authMode = 'login'; authBanner = null; renderAccountModal(); };
    accountModal.querySelector('#goResetFromFind').onclick = () => { authMode = 'resetPw'; authBanner = null; renderAccountModal(); };
    accountModal.querySelector('#modalClose').onclick = () => accountModal.close();
    accountModal.querySelector('#findIdSubmitBtn').onclick = () => {
      if (authBusy) return;
      const recName = accountModal.querySelector('#findNameInput').value.trim();
      const recPhone = accountModal.querySelector('#findPhoneInput').value.trim();
      if (!recName || recPhone.replace(/[^0-9]/g, '').length < 8) {
        authBanner = {ok: false, text: '이름(별명)과 휴대폰 번호를 정확히 입력해 주세요.'};
        renderAccountModal();
        return;
      }
      authBusy = true; authBanner = null; renderAccountModal();
      send('authFindId', {recName, recPhone});
    };
    return;
  }

  if (authMode === 'resetPw') {
    accountModal.innerHTML =
      '<h2 id="accountTitle">비밀번호 찾기 · 재설정</h2>' +
      '<p>가입한 이메일로 재설정 메일을 보낸 뒤, PC에서는 메일 링크 클릭으로 바로 변경하거나 휴대폰에서는 메일 링크 주소를 아래에 붙여넣어 즉시 변경할 수 있어요.</p>' +
      fbHtml +
      '<div class="auth-fields">' +
      '<input id="resetEmailInput" type="email" placeholder="가입한 이메일 주소" value="' + escapeHtml(draftEmail) + '">' +
      '<button type="button" id="sendResetMailBtn" style="background:#2f5947;color:#fff9e4;border:1px solid #d7c38a;padding:9px;border-radius:11px;font-size:14px;font-weight:600"' +
      (authBusy ? ' disabled' : '') + '>' + (authBusy ? '전송 중...' : '1단계 · 재설정 메일 보내기') + '</button>' +
      '</div>' +
      '<details class="account-subbox" open>' +
      '<summary>2단계 · 앱 안에서 바로 새 비밀번호 설정 (휴대폰 겸용)</summary>' +
      '<div class="auth-fields" style="margin-top:9px">' +
      '<input id="resetTokenInput" type="text" placeholder="메일의 Reset 버튼 링크 복사(또는 주소창 URL) 붙여넣기">' +
      '<input id="resetNewPwInput" type="password" placeholder="새 비밀번호 입력 (6자리 이상)">' +
      '<button type="button" id="completeResetBtn" class="primary" style="background:linear-gradient(135deg,#386851,#274d3c);color:#fff9e4;border:1px solid #e2cd94;padding:9px;border-radius:11px;font-size:14px;font-weight:600"' +
      (authBusy ? ' disabled' : '') + '>새 비밀번호로 변경 및 로그인</button></div></details>' +
      '<div class="auth-sublinks" style="margin-top:8px">' +
      '<button type="button" class="auth-link-btn" id="backToLoginFromReset">← 로그인으로 돌아가기</button>' +
      '<button type="button" class="auth-link-btn" id="goFindFromReset">아이디 찾기 →</button></div>' +
      '<div class="cloud-modal-actions"><button type="button" id="modalClose">닫기</button></div>';
    accountModal.querySelector('#backToLoginFromReset').onclick = () => { authMode = 'login'; authBanner = null; renderAccountModal(); };
    accountModal.querySelector('#goFindFromReset').onclick = () => { authMode = 'findId'; authBanner = null; renderAccountModal(); };
    accountModal.querySelector('#modalClose').onclick = () => accountModal.close();
    accountModal.querySelector('#sendResetMailBtn').onclick = () => {
      if (authBusy) return;
      const email = accountModal.querySelector('#resetEmailInput').value.trim();
      draftEmail = email;
      if (!email.includes('@')) {
        authBanner = {ok: false, text: '가입한 이메일 주소를 먼저 입력해 주세요.'};
        renderAccountModal();
        return;
      }
      authBusy = true; authBanner = null; renderAccountModal();
      send('authResetRequest', {email});
    };
    accountModal.querySelector('#completeResetBtn').onclick = () => {
      if (authBusy) return;
      const email = accountModal.querySelector('#resetEmailInput').value.trim();
      const tokenOrUrl = accountModal.querySelector('#resetTokenInput').value.trim();
      const newPassword = accountModal.querySelector('#resetNewPwInput').value;
      draftEmail = email;
      if (!tokenOrUrl || newPassword.length < 6) {
        authBanner = {ok: false, text: '복구 링크(또는 코드)와 6자리 이상의 새 비밀번호를 입력해 주세요.'};
        renderAccountModal();
        return;
      }
      authBusy = true; authBanner = null; renderAccountModal();
      send('authResetComplete', {email, tokenOrUrl, newPassword});
    };
    return;
  }

  const isSignup = authMode === 'signup';
  accountModal.innerHTML =
    '<h2 id="accountTitle">클라우드 계정 · 기록 복구</h2>' +
    '<div class="auth-tabs" role="tablist">' +
    '<button type="button" id="tabLogin" class="' + (!isSignup ? 'active' : '') + '">로그인 · 복구</button>' +
    '<button type="button" id="tabSignup" class="' + (isSignup ? 'active' : '') + '">새 계정 가입</button></div>' +
    '<p>' + (isSignup
      ? '가입 시 이름·휴대폰 번호를 함께 적어 두시면 나중에 이메일을 잊어버려도 [아이디 찾기]로 바로 확인하실 수 있어요.'
      : '로그인하면 현재 휴대폰의 기록은 자동 백업되고, 이전 휴대폰에서 걸었던 기록은 즉시 복구됩니다.') + '</p>' +
    fbHtml +
    '<div id="authForm" class="auth-fields">' +
    '<input id="authEmail" type="email" placeholder="이메일 주소 (예: user@email.com)" autocomplete="email" value="' + escapeHtml(draftEmail) + '">' +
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
    '<div class="cloud-modal-actions">' +
    '<button type="button" id="modalClose">닫기</button>' +
    '<button type="button" id="authSubmitBtn" class="primary"' + (authBusy ? ' disabled' : '') + '>' +
    (authBusy ? '처리 중...' : (isSignup ? '회원가입 하기' : '로그인 및 기록 복구')) + '</button>' +
    '</div></div>';

  accountModal.querySelector('#tabLogin').onclick = () => {
    draftEmail = accountModal.querySelector('#authEmail')?.value || draftEmail;
    authMode = 'login'; authBanner = null; renderAccountModal();
  };
  accountModal.querySelector('#tabSignup').onclick = () => {
    draftEmail = accountModal.querySelector('#authEmail')?.value || draftEmail;
    authMode = 'signup'; authBanner = null; renderAccountModal();
  };
  const findBtn = accountModal.querySelector('#openFindIdBtn');
  if (findBtn) {
    findBtn.onclick = () => {
      draftEmail = accountModal.querySelector('#authEmail')?.value || draftEmail;
      authMode = 'findId'; authBanner = null; renderAccountModal();
    };
  }
  const resetBtn = accountModal.querySelector('#openResetPwBtn');
  if (resetBtn) {
    resetBtn.onclick = () => {
      draftEmail = accountModal.querySelector('#authEmail')?.value || draftEmail;
      authMode = 'resetPw'; authBanner = null; renderAccountModal();
    };
  }
  accountModal.querySelector('#modalClose').onclick = () => accountModal.close();
  const submitAuth = () => {
    if (authBusy) return;
    const email = accountModal.querySelector('#authEmail').value.trim();
    const password = accountModal.querySelector('#authPassword').value;
    const recName = accountModal.querySelector('#authRecName')?.value.trim() || '';
    const recPhone = accountModal.querySelector('#authRecPhone')?.value.trim() || '';
    draftEmail = email;
    if (!email.includes('@') || password.length < 6) {
      authBanner = {ok: false, text: '올바른 이메일과 6자리 이상의 비밀번호를 입력해 주세요.'};
      renderAccountModal();
      return;
    }
    authBusy = true; authBanner = null; renderAccountModal();
    const fields = isSignup ? {email, password, recName, recPhone} : {email, password};
    if (!send(isSignup ? 'authSignUp' : 'authSignIn', fields)) {
      authBusy = false;
      renderAccountModal();
    }
  };
  accountModal.querySelector('#authSubmitBtn').onclick = submitAuth;
  accountModal.querySelector('#authPassword').onkeydown = event => {
    if (event.key === 'Enter' && !isSignup) { event.preventDefault(); submitAuth(); }
  };
}

function applyAuthResult(data) {
  const accountModal = getAccountModal();
  authBusy = false;
  if (data.cloud) cloud = data.cloud;
  updateCloudChip();
  if (data.needsEmailConfirm) {
    authMode = 'login';
    draftEmail = data.email || draftEmail;
    authBanner = {ok: true, text: data.message};
    if (accountModal?.open) renderAccountModal();
    return;
  }
  authBanner = data.message ? {ok: Boolean(data.ok), text: data.message} : null;
  if (accountModal?.open) renderAccountModal();
  if (data.ok && data.message) updateStatus(data.message);
  if (data.reloadHistory || tab === 3) send('history');
  else if (tab === 3 && !selected) show();
}

function canStepBackInUi() {
  if (document.body.classList.contains('departed')) return false;
  if (tab === 3 && selected) return true;
  const joinDetails = panel.querySelector('#joinDetails');
  if (tab === 2 && joinDetails && !joinDetails.hidden) return true;
  return tab !== 0;
}

function alignBackButton() {
  const bar = document.getElementById('backBar');
  const acc = document.getElementById('accountBtn');
  if (!bar || !acc || bar.hidden) return;
  const barRect = bar.getBoundingClientRect();
  const accRect = acc.getBoundingClientRect();
  const rightOffset = Math.max(0, Math.round(barRect.right - accRect.right));
  bar.style.paddingRight = rightOffset + 'px';
}

window.addEventListener('resize', alignBackButton);

function updateBackButton() {
  const showBack = canStepBackInUi();
  const bar = document.getElementById('backBar');
  if (bar) bar.hidden = !showBack;
  if (backNav) {
    backNav.hidden = !showBack;
    if (showBack) backNav.textContent = (tab === 3 && selected) ? '← 기록 목록' : '← 뒤로';
  }
  if (showBack) requestAnimationFrame(alignBackButton);
}

function navigateBack(fromSystem = false) {
  const accountModal = document.getElementById('accountModal');
  if (accountModal?.open) {
    accountModal.close();
    return true;
  }
  const exitDialog = document.getElementById('exitAsk');
  if (exitDialog?.open) {
    exitDialog.close('cancel');
    return true;
  }
  if (document.body.classList.contains('departed')) {
    if (lastWalk || !fromSystem) {
      if (typeof returnHome === 'function') returnHome();
      return true;
    }
    send('closeApp');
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
    if (now - lastHomeBackAt < 2000) {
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
    cloud = data.cloud;
    updateCloudChip();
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
  const groupChanged = JSON.stringify(priorGroup) !== JSON.stringify(group);
  const changed = Boolean(prior) !== hike || groupChanged;
  if (finished && !data.message) {
    waitingForFarewell = prior;
    pending = null;
    send('history');
    return;
  }
  if (priorGroup && !group && !prior && pending === 'leave' && !data.message) {
    pending = null;
    farewell();
    return;
  }
  if (finished) {
    lastWalk = prior;
    send('history');
  }
  if (changed || data.message || (pending === 'stop' && !group && !active)) pending = null;
  if (document.body.classList.contains('departed')) return;
  if (hike && !prior) echoReady = false;
  if (changed && !(tab === 1 && prior && active)) {
    show();
    if (hike && !prior) startEcho();
  }
  lockActions();
  updateStatus(data.message);
  updateStats();
  requestRoute();
}

function applyHistory(data) {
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
  selected = null;
  playIntroNext = false;
  lastHomeBackAt = 0;
  if (index !== 1) prevTabFromLink = null;
  tab = index;
  show();
  if (tab === 3) send('history');
}

function show() {
  mapView?.dispose();
  mapView = null;
  const main = panel.closest('main');
  main.dataset.tab = tab;
  tabs.replaceChildren(...names.map((name,index) => {
    const button = document.createElement('button');
    button.textContent = name;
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
}

function mountainLabel(item, rank) {
  return item.kind === 'village' ? '일상 산책 · 동화 마을 매핑' : rank + '위 ' + item.name;
}

function mountainPicker(disabled, extraClass = '') {
  let rank = 0;
  return '<label class="mountain-picker ' + extraClass + '">코스 선택 <select id="mountain"' + (disabled ? ' disabled' : '') + '>' +
    mountains.map((item, idx) => {
      if (item.kind !== 'village') rank++;
      return '<option value="' + idx + '"' + (mountain === item ? ' selected' : '') + '>' + mountainLabel(item, rank) + '</option>';
    }).join('') + '</select></label>';
}

function bindMountain(selectAction) {
  const el = panel.querySelector('#mountain');
  if (!el) return;
  el.onchange = event => {
    mountain = mountains[Number(event.target.value)];
    selectAction();
  };
}

function showHike() {
  const isVillage = mountain.kind === 'village';
  panel.innerHTML = '<h1>' + (hike ? (isVillage ? '산책 기록 중' : '산행 중') : (isVillage ? '산책 준비' : '산행 준비')) + '</h1>' +
    mountainPicker(Boolean(hike || group), 'home-place-picker') +
    '<div class="dialface">' +
    (hike ? '<div aria-hidden="true" class="butterflies"><i><em></em></i><i><em></em></i><i><em></em></i></div>' : '') +
    '<button id="action" class="hike-control ' + (hike ? 'running' : '') +
    '"><span class="globe-face" aria-hidden="true"><span class="globe-axis"><i></i><i></i><i></i><i></i></span></span>' +
    '<small' + (hike && echoReady ? ' class="echo-lit"' : '') + '>' +
    (hike ? (echoReady ? 'Echo' : '작동 중') : '준비됨') + '</small>' +
    (hike ? '기록 종료' : group ? '동행 준비' : (isVillage ? '운동 시작' : '산행 시작')) + '</button></div>' +
    '<article class="stats"><div><small>경과 시간</small><b id="elapsed">00:00:00</b></div>' +
    '<div><small>이동 거리</small><b id="distance">0.00 km</b></div></article>' +
    '<button class="mountain-link" id="viewMountain"></button><p class="relay" id="recordState" hidden></p>';
  panel.querySelector('#action').onclick = () => {
    if (hike) finishHike();
    else if (group) chooseTab(2);
    else launch('solo');
  };
  const mountainButton = panel.querySelector('#viewMountain');
  mountainButton.textContent = mountain.name + ' 지도 보기';
  mountainButton.onclick = () => chooseTab(1);
  bindMountain(() => showHike());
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

function mapShell(item, isHistoryView = false) {
  const baseLabel = item?.kind === 'village' ? '3D 동화 구역' : '3D 등산로';
  return '<section class="map-card" aria-label="경로 지도"><div class="map-frame">' +
    '<div class="flight-badge" id="flightBadge" hidden></div>' +
    '<canvas aria-label="지도와 기록 경로"></canvas><div class="map-tools" aria-label="지도 조작">' +
    (isHistoryView ? '<button id="replayIntro" class="intro-btn">지구본 비행</button>' : '') +
    '<button id="toggle3D" class="mode-on">3D 뷰</button>' +
    '<button id="toggleSnap" class="mode-on">GPS 보정</button>' +
    (isHistoryView ? '<button id="toggleStamps" class="stamp-on">스탬프</button>' : '') +
    '<button id="zoomIn" aria-label="확대">+</button><button id="zoomOut" aria-label="축소">−</button>' +
    (!isHistoryView ? '<button id="fitMountain">전체</button>' : '') +
    '<button id="fitRoute">' + (isHistoryView ? '맞춤' : '기록 경로') + '</button></div></div>' +
    '<div class="map-note"><span class="trail-key">' + baseLabel + '</span>' +
    '<span class="route-key">도로 보정 꽃길</span><span class="raw-key">원본 GPS 점선</span>' +
    '<small id="mapSource"></small></div></section>';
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
  mapView.autoFitPending = autoFitRoute;
  mapView.recordMeta = selected || active;
  mapView.select(item);
  mapView.setRoute(route, autoFitRoute, selected || active);

  const replayBtn = panel.querySelector('#replayIntro');
  if (replayBtn) replayBtn.onclick = () => mapView.playIntro(true);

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
  if (fitMtn) fitMtn.onclick = () => mapView.fit();
  panel.querySelector('#fitRoute').onclick = () => mapView.fitRoute();
  requestRoute();
  mapView.setRoute(route, autoFitRoute, selected || active);
  if (playIntroNext && route.length) {
    playIntroNext = false;
    mapView.playIntro(false);
  }
}

function showMap() {
  panel.innerHTML = '<h1>코스 지도</h1>' + mountainPicker(Boolean(hike || group)) +
    '<p class="relay" id="visitCount"></p>' + mapShell(mountain, false);
  attachMap(mountain, false);
  const updateCount = () => {
    panel.querySelector('#visitCount').textContent = mountain.kind === 'village'
      ? 'Google Maps 구역 연동 · 3D 동화 마을 풍경 & 도로 벡터 GPS 보정'
      : '2025년 국립공원 탐방객 ' + mountain.visits.toLocaleString('ko-KR') + '명 · 3D 오프라인 등산로';
    panel.querySelector('.trail-key').textContent = mountain.kind === 'village' ? '3D 동화 구역' : '3D 등산로';
  };
  updateCount();
  bindMountain(() => { mapView.select(mountain); updateCount(); });
}

function showGroup() {
  if (group) {
    panel.innerHTML = '<h1>동행</h1><article class="app-card"><strong>' + mountain.name + '</strong>' +
      (group.host ? '<p>동행 코드 <b class="pin">' + group.code + '</b></p>' : '') +
      '<p>' + (group.host || group.ready ? '연결된 참가자 ' + group.members + '명' : '방장 연결 중') + '</p>' +
      (group.running ? '<p>' + group.turn + '번 단말기 차례 · ' +
        (group.gps ? '이 휴대폰이 GPS 기록 중' : '공통 경로 수신 중') + '</p>' : '') + '</article>' +
      '<div class="app-actions">' +
      (group.host && !group.running && group.members > 1 ? '<button data-group-command id="startTogether">동행 시작</button>' : '') +
      (group.running ? '<button id="sharedMap">공통 경로 보기</button>' : '') +
      '<button data-group-command id="endTogether">' + (group.running ? '동행 종료' : '동행 연결 닫기') + '</button></div>';
    const start = panel.querySelector('#startTogether');
    if (start) start.onclick = () => {
      if (send('beginGroup')) { pending = 'begin'; lockActions(); }
    };
    const sharedMap = panel.querySelector('#sharedMap');
    if (sharedMap) sharedMap.onclick = () => { prevTabFromLink = 2; chooseTab(1); };
    panel.querySelector('#endTogether').onclick = () => finishHike();
  } else if (hike) {
    panel.innerHTML = '<h1>동행</h1><article>진행 중인 기록을 종료한 뒤 동행을 시작할 수 있어요.</article>';
  } else {
    panel.innerHTML = '<h1>동행</h1>' + mountainPicker(false) +
      '<article class="app-card"><p>같은 코스를 선택한 참가자끼리 GPS 기록을 번갈아 맡고 공통 경로를 저장합니다.</p>' +
      '<p>휴대폰을 미리 Bluetooth로 페어링한 뒤 방장이 만든 6자리 코드를 입력하세요.</p>' +
      '<div class="app-actions"><button data-group-command id="host">동행 만들기</button>' +
      '<button data-group-command id="join">동행 참가</button><button id="pair">Bluetooth 설정</button></div>' +
      '<section id="joinDetails" hidden><label>방장 기기 <select id="device"></select></label>' +
      '<label>동행 코드 <input id="pin" type="text" inputmode="numeric" maxlength="6" autocomplete="off"></label>' +
      '<button data-group-command id="connect">연결</button></section></article>';
    bindMountain(() => {});
    panel.querySelector('#host').onclick = () => launch('host');
    panel.querySelector('#join').onclick = () => send('devices');
    panel.querySelector('#pair').onclick = () => send('bluetoothSettings');
    panel.querySelector('#connect').onclick = () => {
      const pin = panel.querySelector('#pin').value.trim();
      const address = panel.querySelector('#device').value;
      if (!/^[0-9]{6}$/.test(pin) || !address) {
        updateStatus('방장 기기와 6자리 동행 코드를 확인해 주세요.');
        return;
      }
      launch('join', {pin,address});
    };
  }
}

function showDevices(data) {
  const details = panel.querySelector('#joinDetails');
  if (!details) return;
  if (!data.enabled || !data.devices.length) {
    updateStatus('Bluetooth 설정에서 방장 휴대폰을 페어링한 뒤 다시 시도해 주세요.');
    return;
  }
  const select = details.querySelector('#device');
  select.replaceChildren(...data.devices.map(device => new Option(device.name, device.address)));
  details.hidden = false;
  updateStatus();
  updateBackButton();
  select.focus();
}

function showHistory() {
  if (selected) {
    const targetMtn = mountains.find(item => item.name === selected.mountain) || mountains[0];
    panel.innerHTML = '<h1>산행 경로</h1>' +
      '<p class="relay" id="historySummary">' + selected.mountain + ' · ' + formatDistance(selected.meters) + ' · ' +
      selected.points + '개 위치</p>' + mapShell(targetMtn, true);
    attachMap(targetMtn, true);
    return;
  }
  const cloudBar = cloud.loggedIn
    ? '<div class="cloud-banner"><span>☁ <b>' + escapeHtml(cloud.email) + '</b> · 클라우드 백업 <b>' +
      (cloud.syncedLocal || 0) + '/' + (cloud.totalLocal || history.length) + '건</b> · 절전방지 작동 중</span>' +
      '<button type="button" id="syncNowBtn">지금 동기화</button></div>'
    : '<div class="cloud-banner"><span>☁ 휴대폰을 바꿔도 기록이 그대로 복구되도록 계정을 연결해 두세요.</span>' +
      '<button type="button" id="loginFromHistoryBtn">로그인 · 복구</button></div>';
  panel.innerHTML = '<h1>기록</h1><p class="relay">기록을 선택하면 지구본 하강 후 도로 벡터 GPS 보정과 3D 동화 디오라마가 펼쳐집니다.</p>' +
    cloudBar + '<section id="historyList" class="history-list"></section>';
  const syncNowBtn = panel.querySelector('#syncNowBtn');
  if (syncNowBtn) {
    syncNowBtn.onclick = () => {
      syncNowBtn.disabled = true;
      syncNowBtn.textContent = '동기화 중...';
      send('cloudSync', {forceAll: true});
    };
  }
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
      selected = record;
      playIntroNext = true;
      show();
    };
    list.append(row);
  }
  if (hasMore) {
    const more = document.createElement('button');
    more.textContent = '이전 기록 더 보기';
    more.onclick = () => {
      more.disabled = true;
      send('history', {before:history.at(-1).id});
    };
    list.append(more);
  }
}

show();
setInterval(updateStats, 1000);
