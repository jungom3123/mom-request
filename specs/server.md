# 작업 1. server

기준 문서는 `SPEC.md`이고 여기에는 SPEC에 없는 세부만 적는다. 어긋나면 SPEC이 이긴다. 단 **"확인 필요"**라고 표시한 곳은 일부러 다르게 정한 것이므로 이 문서를 따른다.

## 목표

웹 앱 하나가 키 확인, 검증, 잠금 쓰기, 읽기, 손댄 줄 고치기를 한다. 동시에 보내도 **시트를 세었을 때** 누락과 중복이 0건이다. 뒤 작업이 쓸 테스트 도우미도 만든다.
읽을 곳: SPEC §2, §4.1, §4.2, §5, §8, §11, §13 작업 1.

## 고칠 파일

- `apps-script/Code.gs` (실제 스크립트에 들어가는 유일한 파일), `apps-script/TestOnly.gs` (연습용에만)
- `tests/lib.js`, `tests/server.test.js`

`.gitignore`, `.practice-link`, `node_modules`의 playwright는 이미 준비돼 있다.

## 하지 않을 것

- **배포하지 않는다.** 시트, 스크립트 편집기, 구글 화면에 접속하지 않는다. 조율 세션의 일이다.
- `.practice-link`의 내용을 출력하거나 옮기지 않는다. 오류와 단언 메시지에도 키와 배포 ID가 찍히지 않게 한다.
- 위 네 파일 밖의 파일, `appsscript.json`, `package.json`, clasp, 푸시.
- 숫자를 추측해 넣지 않는다. 잠금 대기 시간은 측정한 뒤 정한다.

## 배포 왕복

1. 테스트와 코드를 쓴다 → 문법 검사 → `VERSION`을 올린다 → 커밋 → **"배포 필요, 버전 n"**이라고 보고하고 멈춘다.
2. 조율 세션이 두 `.gs`를 연습용에 붙여 넣고 기존 배포에 새 버전을 지정한다.
3. 다시 불리면 `node tests/server.test.js`. 실패하면 1로. `.gs`를 한 글자라도 고치면 `VERSION`을 올린다.

같은 문제로 세 번 왕복해도 안 되면 멈추고 보고한다.

| 배포 없이 확인되는 것 | 배포 뒤에만 확인되는 것 |
|---|---|
| 두 `.gs`의 문법, `lib.js`의 `link`·`serve`·`appUrl` | `server.test.js`의 모든 검사, 잠금, 수식 차단, CORS, 측정값 |

문법 검사(파일마다): `node -e "new (require('vm').Script)(require('fs').readFileSync('apps-script/Code.gs','utf8'))"`

## `Code.gs`에서 정할 것

- 첫머리에 `const VERSION = 1;` (테스트가 `/^const VERSION = (\d+);/m`로 읽는다). 파일 주석에 `@OnlyCurrentDoc`.
- 전역 함수는 `doPost(e)`, `doGet()`(항상 `denied`). 도우미는 이름 끝에 `_`. 본문은 `e.postData.contents`, 없으면 `bad`.
- 훅 연결: `typeof testHook_ === 'function'`일 때만 `req.hook`을 `testHook_(req)`로 넘기고, `req.t`가 `t-`로 시작하면 그 탭을 쓴다. 아니면 탭은 항상 `부탁`.
- 탭과 머리글(§4.1의 여덟 개) 확보는 함수 하나로 하고 `tab.new` 훅도 그것을 부른다.
- `urgent`와 `sug`는 `=== true`일 때만 참, 그 밖은 거짓(§8에 없어 여기서 정함).
- **빈 상태 칸은 응답에서 `부탁함`으로 준다.** 시트에는 쓰지 않는다. (**확인 필요**: §4.2는 누가 바꾸는지 적지 않았다)
- `at`, `arrived`는 `toISOString()`. `rev`는 `rows`의 JSON 글자를 MD5(UTF-8)한 16진수.
- 읽을 때 고치는 것(§5.3의 6): ID 없음·겹침, 부탁일시 없음·날짜 아님, `도착함`인데 도착일 없음, **진행 상태(빈 칸, `부탁함`, `확인함`, `주문함`)인데 도착일 있음 → 비움.** 모르는 상태와 `지움` 줄의 도착일은 건드리지 않는다. (**확인 필요**: §4.1은 모르는 상태도 비우라 하고 §4.2는 쓰지 말라 한다)

### 놓치기 쉬운 함정

- **체크박스를 열 전체에 걸면 빈 줄에도 `FALSE`가 생겨 `getLastRow()`가 시트 끝을 가리킨다.** 쓴 줄에만 걸거나 마지막 줄을 `물건` 열로 구한다. 손으로 넣은 줄을 위해 `true`와 글자 `TRUE`를 모두 참으로 읽는다.
- 잠금 해제는 `finally`. 다시 읽기 전에 `SpreadsheetApp.flush()`. `saved`에는 다시 읽어 확인한 것만 넣는다.
- 날짜 칸에 글자가 있을 수 있다. `instanceof Date`와 유효한 시각인지 본다.
- 글자가 숫자나 날짜로 바뀌면 안 된다(이름 `1/2`, `007`).
- 한 줄을 쓸 때 머리글 위치로 배열을 만든다(열 순서가 바뀌어도 되게). 모르는 열은 비운다.
- `KEY` 속성이 비었는지 먼저 본다. 로그에 키와 본문을 남기지 않는다.

## `TestOnly.gs`에서 정할 것

`testHook_(req)` 하나. 탭 이름이 `t-`로 시작하지 않으면 거절. 서버와 같은 잠금. **뒤 작업이 `lib.js`와 훅을 고칠 수 없으므로 모양을 아래로 고정한다.**

| 훅 | `args` | 응답 (`ok: true`와 함께) |
|---|---|---|
| `tab.new`, `tab.drop`, `reverse` | 없음 | |
| `raw` | 없음 | `head`, `values`, `display`, `formulas`. 머리글 줄을 뺀 2차원 배열, 날짜는 ISO 글자 |
| `append` | `{rows: [{머리글: 값}]}` | 없는 머리글은 빈 칸. ID를 만들지 않는다 |
| `edit`, `remove` | `{id, head, value}`, `{id}` | `found` |
| `moveColumn` | `{head, to}` (`to`는 1부터) | |
| `dropColumn` | `{head}` | (**확인 필요**: §5.4에 없다. §4.2의 "머리글을 지움"을 만들려고 넣었다) |

`append`와 `edit`에서 `부탁일시`, `도착일`은 날짜로 읽히는 글자면 날짜로, 아니면 글자 그대로 넣는다. `급해요`, `제안`은 참·거짓 그대로.

## `tests/lib.js`에서 정할 것 (§11.1. `serve`와 `appUrl`의 모양은 **확인 필요**, 뒤 작업에 필요해 바꿨다)

- `link()`: 파일이 없으면 만들 파일 이름과 형식만 알려 주고 끝낸다.
- `api(body)`: `fetch(주소, {method: 'POST', body: JSON.stringify(…)})`, 헤더 없음. `'k' in body`면 그 값을 쓴다. JSON이 아니면 앞 200자를 붙여 던진다.
- `hook(name, tab, args)`: `{hook, t, args}`를 `api`로 보내고 응답을 돌려준다. `newTab()`: `t-` + 무작위 8자로 `tab.new`.
- `serve(port = 0)`: `{url, close}`, `url`은 `http://localhost:<포트>`. 저장소 밖과 점으로 시작하는 파일은 내주지 않는다(`.practice-link`). `/`는 `index.html`, `/_bare`는 `<script src="/sync.js">`만 있는 빈 페이지. 파일 형식 머리글을 붙인다. **`close()`는 `closeAllConnections()`로 열린 연결까지 끊는다**(뒤 작업이 "서버를 꺼도 열림"을 증명한다). `port`는 같은 주소로 다시 켜기 위해서다.
- `appUrl(page, {role, tab, k})`: `page + '#d=…&k=…&r=…&t=…'`. `k`가 없으면 `link()`의 값.
- 맨 위에서 `playwright`를 읽지 않는다.

## 먼저 만들 실패 테스트 (`tests/server.test.js`)

node 스크립트와 `assert`. 검사마다 `newTab()`으로 자기 탭, 끝에 지운다. 판정은 `raw`로 읽은 시트다.

1. 응답의 `v`가 `Code.gs`의 `VERSION`과 같다. 다르면 "배포가 옛 버전"이라 알리고 끝낸다.
2. **동시 40건.** 두 갈래에서 20건씩 `Promise.all`, 요청 하나에 물건 하나. 10건은 같은 ID로 한 번 더 동시에 보낸다. **`busy`, JSON이 아닌 응답, 네트워크 오류는 모두 다시 보낸다**(건당 최대 10번, 종류별 횟수 출력. 구글의 동시 실행 한도일 수 있다). 끝에 시트에 40줄, ID마다 한 줄, `saved`의 ID는 모두 시트에 있다. 걸린 시간 출력.
3. 키 없음, 빈 키, 틀린 키, `GET`: `denied`이고 시트가 그대로(읽기와 쓰기 각각).
4. 검증: 이름 0자·41자, 분류 21자, ID 모양, 모르는 상태, 날짜 아님 → 그 ID만 `dropped`, 같은 요청의 정상 항목은 저장. 하루 넘게 미래인 `at`은 지금 시각. `add` 51개와 20,000자 초과는 `bad`.
5. §5.3의 `set` 표 여덟 줄. `도착함`에서 도착일이 채워지고 다시 보내도 그대로.
6. 수식: `=1+1`, `+82`, `-x`, `@a`를 이름과 분류로 → `formulas`가 비고 `display`가 보낸 글자와 같다. `1/2`, `007`도.
7. §4.2 표: ID 없는 줄, 겹친 ID, 빈 날짜, 날짜 아닌 글자, 빈 상태(응답은 `부탁함`, 시트는 빈 칸), 모르는 상태, 빈 물건, 손으로 `도착함`(도착일 채움), 되돌림(도착일 비움), `dropColumn`(오른쪽에 다시 생김).
8. `moveColumn`과 `reverse` 뒤에도 `add`, `set`이 맞는 줄에 들어간다.
9. `rev`가 같으면 `same`, `edit` 뒤에는 `rows`. `sug: true`로 보낸 것이 참으로 온다.
10. localhost 출처: `serve()` 뒤 Playwright로 `url + '/icon.svg'`를 열고 `page.evaluate`의 `fetch`로 읽기와 쓰기. `close()` 뒤에는 같은 주소의 `fetch`가 실패한다.
11. `node tests/server.test.js measure`일 때만: 폰 두 대가 3초 간격으로 10분 호출할 때의 오류 수, 500줄일 때 왕복 시간.

## 완료 기준

- 배포 뒤 `node tests/server.test.js` 통과, `measure` 한 번 실행.
- `Code.gs`가 혼자서 문법 검사를 통과하고, 훅 함수가 없을 때 `hook`과 `t`를 무시하는 것이 코드로 분명하다.
- 보고: §2 "아직 모르는 것" 여섯 항목의 측정값, 고른 잠금 대기 시간과 수식 차단 방법, `CHANGELOG.md`용 한 줄.
