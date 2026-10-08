# 옮김 MVP

수도권 원룸·가정·보관·소형 사무실 이사를 위한 정적 랜딩과 조건 우선 견적 데모입니다.

## 확인과 빌드

별도 의존성 설치 없이 Node.js 24 이상에서 실행합니다.

```bash
npm test
npm run build
```

배포 가능한 파일은 `dist/`에 생성됩니다. 소스맵과 개발용 `MovingEstimate` 검사 API는 배포 산출물에 포함하지 않습니다.

## 로컬 실행

```bash
npm run local
```

빌드 후 `dist/` 정적 서버와 mock API를 함께 띄웁니다. 브라우저에서 `http://127.0.0.1:4173`을 엽니다. `/api/*` 요청은 mock API(기본 8788, `API_PORT`로 변경)로 프록시됩니다. `src/`·`public/` 변경 시 자동 재빌드 후 브라우저가 새로고침되고, `mock-api/` 변경 시 mock API가 재시작됩니다.

정적 파일만 확인할 때는:

```bash
python3 -m http.server 4173 --directory dist
```

## 운영 배포

```bash
docker compose up -d --build
```

컨테이너는 외부 `traefik_default` 네트워크를 사용하며, `https://ongim.devfor.link`의 TLS 라우터로 공개됩니다. 외부 접근은 Cloudflare Tunnel(`~/.cloudflared/config.yml`의 `ongim.devfor.link` ingress → Traefik)을 경유합니다.

배포는 Portainer 스택 `moving-demo`(GitOps, `main`의 `compose.yaml`)이 담당합니다. `git tag vX.Y.Z && git push origin vX.Y.Z`를 하면 Forgejo webhook(`refs/tags/*` push)이 Portainer 스택 webhook을 호출해 최신 `main`을 자동으로 리빌드·재배포합니다. 태그가 가리키는 커밋이 아니라 항상 `main` HEAD가 배포되므로 태그는 배포 트리거로만 사용합니다.

## 릴리스 점검

- 360px, 390px, 430px에서 제목·마스코트·44px 이상 터치 영역 확인
- 키보드로 견적 폼의 이전·다음·오류 메시지 확인
- 필수 조건 누락 시 현재 단계에서 이동하지 않는지 확인
- canonical, OG title/description/image 및 공유 미리보기 확인
- 실제 가격·보장 금액·응답 시간 등 검증되지 않은 운영 주장을 추가하지 않기
