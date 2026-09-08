# 08. 배포 — ongim.devfor.link

공개 주소는 https://ongim.devfor.link 로 확정했다.

- 정적 산출물: Docker 다단계 빌드 → Nginx
- 라우팅: `traefik_default` 외부 네트워크, `Host(ongim.devfor.link)`, `web,websecure` + TLS
- 검색·공유: canonical·OG URL을 `https://ongim.devfor.link/` 기준으로 반영하고, 메신저 호환용 1200×630 PNG OG 이미지를 제공
- 정적 자산: 빌드 시 CSS·JS 내용 해시를 URL 쿼리에 반영하고 Nginx에서 1년 캐시; 루트·`index.html`·404는 `no-cache`
- 잘못된 경로: Nginx가 브랜드 복구 화면과 HTTP 404를 반환하고, 중첩 URL에서도 자산은 루트 경로로 로드
- 검증: 정적 테스트, 컨테이너 기동, Traefik 경유, 공개 HTTPS 주소 응답과 CSP·HSTS·프레임 차단·MIME 스니핑 차단 헤더, 원본 Nginx의 HTML `no-cache`·해시 CSS 1년 캐시, 공개 404 복구 화면 및 Playwright 360·390·430px 가로 넘침 없음·주요 터치 영역 44px 이상·개인정보 제외 조건 복사/공유 확인
