# PROJECT KNOWLEDGE BASE

**Generated:** 2026-12-26
**Commit:** 5f11418
**Branch:** main

## OVERVIEW

엄마가 물건을 골라 카카오톡으로 부탁하면 부탁함 → 확인함 → 주문함 → 도착함을 엄마와 아들 폰이 함께 보는 모바일 웹앱.
**60대 엄마를 위한 제품이다.** 처음 쓰는 부모님도 혼자 할 수 있는지로 판단하고, 하는 법은 글로만 적지 않고 화면에서 짚어 준다.
빌드 없는 정적 파일(GitHub Pages) + 구글 시트에 붙은 Apps Script 웹 앱. 프레임워크, `package.json`, 번들러가 없다.

## STRUCTURE

```
mom-request/
├── index.html      # 화면 전부: CSS, 마크업, 그리기 코드
├── sync.js         # 링크 해석, 보관함, 주기적 읽기. 전역 Sync 하나만 낸다
├── suggest.js      # 제안 계산 순수 함수. 브라우저 전역이자 node 모듈
├── sw.js           # 오프라인 열기. 네트워크 우선
├── test.js         # 링크 없이 쓰는 앱의 고정 계약. 고치지 않는다
├── tests/          # 연습용 시트에 쓰는 테스트 (tests/AGENTS.md)
├── apps-script/    # 시트에 손으로 붙여 넣는 서버. 푸시해도 배포되지 않는다
└── specs/          # 처음 만들 때의 작업 지시서. 지금 동작의 기준은 SPEC.md
```

## WHERE TO LOOK

| 할 일 | 위치 | 참고 |
|---|---|---|
| 고를 물건 바꾸기 | `index.html`의 `CATALOG` | 분류 이름이 시트 값이 된다. `tint`는 분류의 색 |
| 아들 화면 묶음 | `index.html`의 `GROUPS`, `renderSon` | 묶음은 상태로 정해진다 |
| 날짜, 물건, 상태의 표 | `index.html`의 `askTable` | 엄마 첫 화면, 아들 화면, 지난 부탁이 함께 쓴다 |
| 상태 글자 | `index.html`의 `statusText` | 색 규칙은 `design.md` |
| 전송, 재시도, 오프라인 | `sync.js` | 규칙은 SPEC §6 |
| 제안 날짜 | `suggest.js` | 계산식은 SPEC §7 |
| 서버 검증과 쓰기 | `apps-script/Code.gs` | 계약은 SPEC §5 |
| 색, 글자, 간격, 문구 규칙 | `design.md` | 새 값은 사용자에게 먼저 묻는다 |

## CODE MAP

| Symbol | Type | Location | Refs | Role |
|---|---|---|---|---|
| `Sync` | 전역 객체 | `sync.js` | add 3, set 7, rows 8 | 화면과 서버 사이의 유일한 통로 |
| `suggest` | 함수 | `suggest.js` | 11 | `(records, today)` → 살 때가 된 물건 |
| `render` | 함수 | `index.html` | 8 | 화면 세 개를 통째로 다시 그린다 |
| `h` | 함수 | `index.html` | 58 | DOM 만들기. 글자는 항상 텍스트로 들어간다 |
| `handle_` | 함수 | `apps-script/Code.gs` | 1 | 키 확인, 검증, 응답. `doPost`의 본체 |
| `write_` | 함수 | `apps-script/Code.gs` | 1 | 잠금 안에서 쓰고 다시 읽어 확인 |
| `decide_` | 함수 | `apps-script/Code.gs` | 1 | 상태는 앞으로만 간다 |
| `read_` | 함수 | `apps-script/Code.gs` | 7 | 열을 머리글 이름으로 찾는다 |

## CONVENTIONS

- `<script src>` 순서는 `suggest.js`, `sync.js`, 본문. 모두 같은 전역 공간을 쓴다. `file://`에서도 열려야 해서 ES 모듈을 쓰지 않는다.
- 다시 그려도 초점을 지키려면 새 버튼에 `dataset.k`를 단다.
- `Sync.linked`가 거짓이면 네트워크 요청이 0건이어야 한다.
- 시트에서 온 줄은 `rows()`로 읽는다. 빈칸을 떼고 빈 분류를 `기타`로 맞춘다. `Sync.rows()`를 바로 쓰면 같은 물건이 둘로 갈린다.
- 주석, 문서, 커밋 메시지는 한국어. 커밋은 `feat:` `fix:` `docs:` 뒤에 사용자에게 달라지는 점을 쓴다.
- 의미 있는 변경은 `CHANGELOG.md`에 날짜와 함께 한 줄.

### 함께 고쳐야 하는 것

| 바꾸는 것 | 같이 볼 곳 |
|---|---|
| 상태 이름 | `Code.gs`와 `index.html`의 `STEPS`, `sync.js`의 `rows`, `suggest.js`의 진행 중 목록, 시트 드롭다운 |
| 이름 40자, 분류 20자 | `Code.gs`의 `checkAdd_`, `index.html`의 `due`와 입력칸 `maxLength` |
| 앱이 읽는 정적 파일 추가 | `sw.js`의 `FILES` |
| 서버 코드 | `Code.gs`의 `VERSION`을 올리고 다시 배포. `server.test.js`가 `const VERSION = 숫자;` 줄을 읽어 배포된 번호와 비교한다 |
| 오류 이름 `denied` | `Code.gs`, `sync.js`의 `send`, `index.html`의 `denied` |
| 화면 동작 | `SPEC.md` §9와 `design.md` |
| 엄마 화면의 버튼 이름, 고르고 보내는 순서 | `index.html`의 `GUIDE`(사용법이 짚는 곳과 글) |
| 색, 글자 크기, 높이 토큰 | `index.html`의 `:root`와 `design.md`의 표. `design.test.js`가 둘을 비교한다 |

## ANTI-PATTERNS (THIS PROJECT)

- **비밀 값 커밋 금지.** 저장소는 공개이고 `main`에 푸시하면 루트 전체가 웹에 올라간다. 시트 ID, 배포 ID, 키, 이메일을 어떤 파일에도 쓰지 않는다. 초대 링크가 곧 열쇠다.
- **`.practice-link`를 출력하지 않는다.** 연습용 키가 들어 있다.
- **`test.js`를 고쳐 통과시키지 않는다.** 틀렸다고 보이면 멈추고 사용자에게 알린다.
- **칩, 카드, 알약 버튼, 이모지 아이콘 금지.** 사용자가 AI 티가 난다고 싫어한다. 화면을 고치기 전에 `design.md`의 "쓰지 않는 것"을 본다.
- **`innerHTML` 금지.** 시트 값은 누구나 적을 수 있는 글자다.
- **"새 배포" 금지.** 주소가 바뀌어 가족의 링크가 끊긴다. 기존 배포에 새 버전을 지정한다.
- **`TestOnly.gs`를 실제 시트에 넣지 않는다.** 연습용에만 넣는다.
- **`appendRow`를 잠금 없이 쓰지 않는다.** 응답은 성공인데 줄이 사라진다(SPEC §2에 측정값).
- **상태를 뒤로 돌리는 기능을 앱에 넣지 않는다.** 되돌리기는 시트에서만 한다. 늦게 도착한 요청이 고친 상태를 덮지 않게 하는 규칙이다.

## COMMANDS

```bash
npm i --no-save --no-package-lock playwright@1.61.1   # 처음 한 번
node test.js                                          # 링크 없는 앱 전체 흐름. 네트워크 저장 없음
node tests/suggest.test.js                            # 계산식만
node tests/<이름>.test.js                             # 연습용 시트에 쓴다. tests/AGENTS.md 먼저
```

배포: 화면은 `main` 푸시로 자동. 서버는 Apps Script 편집기에 `Code.gs`를 붙여 넣고 배포 관리 → 기존 배포 수정 → 새 버전.

## NOTES

- `Content-Type`을 붙이면 CORS 사전 요청에서 막힌다. 본문은 문자열로만 보낸다.
- 거절은 HTTP 상태가 아니라 본문의 `error`로 판정한다. 상태는 항상 200이다.
- `replaceChildren`은 `null`을 글자로 넣는다. `h`는 `null`을 거른다.
- `specs/screens.md`의 고정 문구와 아들 화면 설명은 옛 화면 기준이다.
