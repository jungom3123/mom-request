# 작업 3. sync

기준 문서는 `SPEC.md`이고 여기에는 SPEC에 없는 세부만 적는다. 어긋나면 SPEC이 이긴다. 단 **"확인 필요"**라고 표시한 곳은 일부러 다르게 정한 것이므로 이 문서를 따른다.

## 목표

화면 없이 동작하는 동기화 층. 초대 링크를 읽고, 보낼 것을 폰에 먼저 쌓고, 서버가 확인한 것만 빼고, 화면이 보일 때 3초마다 읽는다. 인터넷 없이 앱이 열리게 하는 서비스 워커도 만든다.
읽을 곳: SPEC §3의 `Sync` 표, §4.3, §4.4, §5.1, §5.2, §6, §11, §13 작업 3, `specs/server.md`의 `lib.js`.

**시작 조건:** `node tests/server.test.js`가 통과하고 `suggest.js`가 있다.

## 고칠 파일

`sync.js`, `sw.js`(저장소 루트), `tests/sync.test.js`. 모두 새로 만든다.

## 하지 않을 것

- 위 세 파일 밖의 파일. 서비스 워커 **등록**은 작업 4가 `index.html`에 넣는다. 푸시.
- DOM을 그리지 않는다. 알림창과 토스트도 없다.
- 테스트용 손잡이를 `Sync`에 넣지 않는다(`externalUrl` 하나만 예외). 시간은 `page.clock`으로 넘긴다.
- `.practice-link`의 값을 출력하지 않는다.

## `sync.js`에서 정할 것

- **전체를 즉시 실행 함수로 감싸고 전역에는 `Sync` 하나만 낸다.** `index.html`과 같은 전역 공간이라 `load`, `save`, `log`, `cart`, `st`, `go` 같은 이름이 겹치면 페이지가 문법 오류로 멈춘다.
- 링크가 없으면(`file://`의 `test.js` 포함) `Sync.linked = false`이고 **이벤트 등록, 타이머, 요청, `localStorage` 쓰기가 하나도 없다.** (예외 하나: 열린 탭에서 초대 링크를 열었을 때 페이지를 새로 읽는 `hashchange`) `rows()`는 `[]`, `pending`은 `0`, `add`와 `set`은 아무것도 하지 않는다.
- `localStorage` 읽기와 쓰기는 모두 `try`로 감싼다.
- 링크(§4.4): `new URLSearchParams(location.hash.slice(1))`. `d`가 모양에 맞고 `k`가 있으면 쓰고 `link`에 저장, 아니면 저장된 `link`. 이름공간이 다른 사본과 보관함은 보이지 않을 뿐 지우지 않는다.

### 보관함과 사본 (§6의 1~7)

- `add`의 한 건: `{id, at, cat, name, urgent, sug}`. `id`는 `crypto.randomUUID()`, `at`은 주지 않으면 지금 시각의 ISO 글자. `urgent`와 `sug`는 참·거짓으로 맞춘다.
- `set`의 한 건: `{id, status, at}`. 같은 `id`가 있으면 바꿔치운다. `at`은 누른 시각이고 서버로는 보내지 않는다.
- **전송 중인 것의 사본을 따로 든다.** 응답의 `saved`와 `dropped` 가운데 "보낸 것과 값이 같은 항목"만 뺀다. 전송 중에 같은 줄을 또 바꿨다면 새 값은 남는다.
- `Sync.set(ids, '지움')`이 **아직 전송되지 않은** 부탁을 만나면 `add`에서 빼기만 한다. 전송 중이면 `set`에 넣는다.
- `rows()` = 사본 + 보관함:
  - 미전송 부탁은 `status: '부탁함'`, `arrived: ''`, `pending: true`인 줄.
  - 보관함의 `set`은 그 줄의 `status`를 덮는다. **`pending`은 미전송 부탁에만 참**(누를 때마다 "아직 안 보냄"이 깜박이지 않게).
  - 덮은 값이 `도착함`이고 `arrived`가 비었으면 보관함 항목의 `at`을 넣는다(응답 전에도 "오늘 도착"으로 보이게). 부를 때마다 새 시각을 만들면 `onchange` 비교가 늘 달라진다.
  - `지움`인 줄은 뺀다. 사본과 미전송에 같은 `id`가 있으면 사본 것 하나만.
- `Sync.pending`은 `add`와 `set`에 남은 건수의 합.
- `Sync.onchange`: `rows()`, `status`, `pending`을 글자로 만들어 앞의 것과 다를 때만 부른다.

### 요청 돌리기 (§6의 5, 8~12)

- 함수 하나가 요청 하나를 보낸다. 진행 중이면 "한 번 더" 표시만 하고 끝나면 바로 다시 돈다.
- 본문 `{k, rev, add: 앞 50개, set: 앞 50개(id와 status만), t}`. `fetch(주소, {method: 'POST', body, keepalive: true, signal})`, 헤더 없음.
- **`keepalive` 요청이 웹 앱의 리다이렉트를 따라가 정상 응답을 받는지 테스트로 먼저 확인한다.** 안 되면 빼고 보고한다.
- 보내지 않는 때: `denied`일 때, 그리고 보관함이 비었는데 화면이 가려져 있을 때.
- **`document.visibilityState`는 매번 새로 읽는다**(테스트가 이 값을 바꿔 가려짐을 만든다).
- 바로 도는 때: 처음 읽혔을 때, `Sync.add`, `Sync.set`, `document`의 `visibilitychange`(보이게 됨), `window`의 `online`과 `pageshow`.
- 응답 처리 순서: 보관함에서 빼기 → `rows`가 왔으면 사본 교체(`same`이면 그대로) → 저장 → `onchange`.
- `Sync.status`: 처음은 `'ok'`(`navigator.onLine`이 거짓이면 `'offline'`). `fetch`가 던지거나 30초에 끊기면 `'offline'`, JSON이 아니거나 `busy`·`bad`면 `'error'`, `denied`면 `'denied'`, 정상이면 `'ok'`.
- 다음 차례는 `setTimeout` 하나. 성공 3초, 실패 5, 10, 20, 40, 60초.

### 카카오톡 (§6의 14)

- `Sync.externalUrl(ua, href)`: UA에 `KAKAOTALK`이 있고 `href`의 `#`에 링크가 있으면 `kakaotalk://web/openExternal?url=` + `encodeURIComponent(href)`, 아니면 `null`. (§3 표에 없는 이름이다. **확인 필요**)
- 값이 나오고 `sessionStorage`에 표시가 없으면 표시를 남기고 `location.href`를 바꾼다. 나머지는 평소처럼 동작한다.

## `sw.js`에서 정할 것

- 설치: `['./', 'index.html', 'sync.js', 'suggest.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png']`. **`./`를 빼면 초대 링크 주소가 오프라인에서 열리지 않는다.** 모두 상대 경로(Pages는 하위 폴더에서 내준다).
- `skipWaiting()`과 `clients.claim()`으로 첫 방문에서 바로 맡는다.
- 같은 출처의 `GET`만: 네트워크에서 받으면 돌려주면서 캐시를 갱신하고, 실패하면 캐시(`ignoreSearch`). 그 밖에는 `respondWith`를 부르지 않는다.

## 먼저 만들 실패 테스트 (`tests/sync.test.js`)

`lib.js`의 `serve`, `appUrl`, `newTab`, `hook`, `dropTab`을 쓴다. 검사마다 자기 탭과 새 컨텍스트. 저장 여부는 `raw`로 읽은 시트. `Sync`는 `page.evaluate`로 부르고 페이지는 `appUrl(url + '/_bare', …)`.

도구: 요청 세기는 `page.on('request')`의 `script.google.com`. **웹 앱만 끊기**는 `page.route`에서 `route.abort()`(`context.setOffline`은 localhost도 끊어 `/_bare`를 새로 고칠 수 없다). 응답만 끊기는 `route.fetch()` 뒤 `route.abort()`. 가려짐은 `document.visibilityState`를 `defineProperty`로 `'hidden'`으로 바꾸고 `visibilitychange`를 낸다. 긴 대기는 `page.clock`.

1. 링크 없이 열면 `Sync.linked`가 거짓, 10초를 넘겨도 요청 0건, `localStorage`가 비고, 전역에 새로 생긴 이름은 `Sync`뿐.
2. 링크로 열고 `Sync.add` → 시트에 한 줄, 보관함이 비고 그 줄의 `pending`이 거짓. (`keepalive` 확인)
3. 웹 앱을 끊고 `Sync.add` → `pending` 줄, `status`는 `'offline'` → 새로 고침해도 보관함에 남음 → 풀면 시트에 한 줄.
4. 응답만 끊는다 → 보관함에 남음 → 풀면 다시 보내고 시트에는 한 줄(중복 0).
5. 훅으로 줄을 지운 뒤 `Sync.set` → `dropped`로 보관함에서 빠진다.
6. 틀린 키: `status`가 `'denied'`, 요청이 더 나가지 않고 `Sync.add`한 것은 보관함에 남는다.
7. 덧씌우기: 읽기 응답을 붙잡아 둔 채 `Sync.set(id, '확인함')` → `rows()`가 바로 `확인함`. 붙잡힌 응답이 도착해도 `부탁함`으로 돌아가지 않는다.
8. 전송 중에 같은 줄을 `주문함`으로 또 바꾸면 끝에 시트가 `주문함`.
9. 미전송 부탁을 `Sync.set(id, '지움')` → 요청 없이 보관함에서 빠지고 풀어도 시트에 줄이 없다.
10. 가려지면 읽기가 멈춘다(30초를 넘겨도 0건). 가려진 채 `Sync.add`는 전송된다. 다시 보이면 바로 한 번 읽는다.
11. 실패가 이어지면 요청 간격이 5, 10, 20, 40, 60, 60초.
12. `onchange`: 변화 없는 읽기 세 번 동안 0번, 훅으로 한 칸을 고치면 1번. `도착함`을 누른 뒤에도 변화 없는 읽기에는 0번.
13. 탭을 바꾼 링크로 같은 브라우저에서 다시 열면 앞 탭의 보관함이 새 탭 시트로 가지 않는다.
14. `Sync.externalUrl`: 카카오 UA + 링크 → 인코딩된 주소. 다른 UA나 링크 없는 주소 → `null`.
15. **서비스 워커.** 고치지 않은 `index.html`을 `url + '/'`로 열고 테스트가 `navigator.serviceWorker.register('sw.js')` → `ready`와 `controller`를 기다림 → `close()` → **캐시에 없는 주소의 `fetch`가 실패함을 먼저 단언**(서버가 정말 꺼졌는지) → 새로 고침해도 `.screen` 세 개가 보인다. (**확인 필요**: §11.2는 `/_bare`라고 했지만 캐시 목록에 없고, 열려야 하는 것은 `index.html`이다)

## 완료 기준

- `node tests/sync.test.js`와 `node test.js` 통과.
- 보고: `CHANGELOG.md`용 한 줄, `keepalive` 확인 결과, 작업 4가 알아야 할 것.
