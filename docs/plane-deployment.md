# 08. 배포 — ongim.devfor.link

공개 주소는 https://ongim.devfor.link 로 확정했다.

- 정적 산출물: Docker 다단계 빌드 → Nginx
- 라우팅: `traefik_default` 외부 네트워크, `Host(ongim.devfor.link)`, `web,websecure` + TLS
- 검색·공유: canonical·OG URL을 `https://ongim.devfor.link/` 기준으로 반영하고, 메신저 호환용 1200×630 PNG OG 이미지를 제공
- 검증: 정적 테스트, 컨테이너 기동, Traefik 경유, 공개 HTTPS 주소 응답과 CSP·HSTS·프레임 차단·MIME 스니핑 차단 헤더 확인
