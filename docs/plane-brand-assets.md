# 07. 브랜드 자산 — 옮김

## 방향

청록 계열은 사용하지 않는다. `옮김`은 **딥 네이비 #182B49**를 신뢰의 기준색으로, **코랄 오렌지 #F26A4F**를 견적 시작·확인·행동을 위한 강조색으로 사용한다. 배경은 아이보리 `#FFF9F2`, 보조 면은 소프트 라일락 `#EDE7F6`로 둔다.

## 마스코트

![체크리스트를 든 옮김 이사 마스코트](https://forgejo.dgst.me/choihunchul/moving-demo/raw/branch/feature/moving-service-mvp/public/mascot-ongim.png)

- 이름: 옮김 마스코트
- 역할: 이사 조건을 차분하게 확인하도록 돕는 안내자
- 사용처: 메인 히어로, 상담 완료 상태, 카카오 챗봇 프로필·안내 카드
- 금지: 캐릭터 주변에 별도 슬로건·말풍선·과도한 장식 추가

## 파비콘

![옮김 파비콘](https://forgejo.dgst.me/choihunchul/moving-demo/raw/branch/feature/moving-service-mvp/public/favicon-ongim.png)

- 1024px PNG 원본을 제공하며 브라우저 파비콘으로 연결
- 네이비 접힌 상자와 코랄 확인 표식만 남겨 작은 크기에서도 식별되도록 설계

## 구현 체크포인트

- 메인 랜딩 히어로에 마스코트 반영
- `favicon-ongim.png`를 HTML `<link rel="icon">`으로 연결
- OG 이미지를 네이비·코랄 팔레트로 교체
- 공개 산출물은 빌드 단계에서 `dist/`에 복사되도록 검증
- Docker Playwright Chromium으로 1440px 데스크톱과 390px 모바일 화면을 시각 검수
