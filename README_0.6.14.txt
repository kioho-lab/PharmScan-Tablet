Pharm Desk V0.6.14 — 화면 약품명 간소화

기존 V0.6.13 GitHub 저장소에 index.html, app.js, drug-name.js 3개를 덮어쓰기/추가.
기존 daily-usage.js, product-aliases.js, stock-sync.js, style.css, logic.js,
catalog 폴더, manifest 및 Firestore 규칙은 그대로 유지합니다.
README와 tests는 업로드할 필요 없습니다.

약품명 괄호 안 성분명을 표시 화면에서만 생략합니다.
최근 처리내역/재고 관리/반품/일별 사용량/상세 및 경고에 적용했습니다.
원본 마스터의 전체 약품명, 성분명 검색, 표준코드, 기존 재고 집계는 유지합니다.
수량·함량·포장·1회용 등 구분 정보, 인식이 불확실한 괄호, 이름이 같아져 구분하기 어려운 약품은 원문을 유지합니다.
공개 약품 마스터의 자주 사용되는 성분 표기와 보수적인 성분명 규칙을 사용합니다.
기존 Firebase 데이터/규칙 수정 필요 없음.
JS 문법, 표시명 단위 테스트, 기존 사용량/동기화 테스트 통과.
실제 약국 Firebase 및 기기 화면 테스트는 미실시.
