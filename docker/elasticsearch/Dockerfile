# 로컬 측정용 Elasticsearch: 공식 이미지에 한국어 형태소 분석기(nori)만 추가합니다.
# 변경 전·후를 같은 버전으로 측정해야 하므로 버전은 docker-compose.local.yml에서 고정합니다.
ARG ES_VERSION=8.19.25
FROM docker.elastic.co/elasticsearch/elasticsearch:${ES_VERSION}

RUN bin/elasticsearch-plugin install --batch analysis-nori
