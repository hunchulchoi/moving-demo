# 08. 배포 — ongim.devfor.link

공개 주소는 https://ongim.devfor.link 로 확정했다.

- 정적 산출물: Docker 다단계 빌드 → Nginx
- 라우팅: `traefik_default` 외부 네트워크, `Host(ongim.devfor.link)`, `web,websecure` + TLS
- 검색·공유: canonical·OG URL 및 이미지를 `https://ongim.devfor.link/` 기준으로 반영
- 검증: 정적 테스트 8개, 컨테이너 기동, Traefik 경유, 공개 HTTPS 주소 응답 확인
