# Multi-stage layered Spring Boot 3.4 container (Java 21 + Generational ZGC, non-root user)
FROM eclipse-temurin:21-jre-alpine AS extractor
WORKDIR /extract
COPY build/libs/yq-hq-admin-server.jar app.jar
RUN java -Djarmode=tools -jar app.jar extract --layers --launcher --destination extracted

FROM eclipse-temurin:21-jre-alpine
RUN addgroup -S yqhq && adduser -S yqhq -G yqhq \
    && mkdir -p /app /opt/yq-hq-admin/logs /opt/yq-hq-admin/pg-backups \
    && chown -R yqhq:yqhq /app /opt/yq-hq-admin

WORKDIR /app
COPY --from=extractor --chown=yqhq:yqhq /extract/extracted/dependencies/ ./
COPY --from=extractor --chown=yqhq:yqhq /extract/extracted/spring-boot-loader/ ./
COPY --from=extractor --chown=yqhq:yqhq /extract/extracted/snapshot-dependencies/ ./
COPY --from=extractor --chown=yqhq:yqhq /extract/extracted/application/ ./

USER yqhq
EXPOSE 18790

ENV JAVA_OPTS="-XX:+UseZGC -XX:+ZGenerational -XX:MaxRAMPercentage=60.0 -Dfile.encoding=UTF-8" \
    YQ_HQ_HOST=0.0.0.0 \
    YQ_HQ_PORT=18790 \
    YQ_HQ_CONTEXT_PATH=/master \
    YQ_HQ_SEED_DEMO=false \
    YQ_LOG_DIR=/opt/yq-hq-admin/logs

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD CTX="${YQ_HQ_CONTEXT_PATH%/}"; wget -qO- "http://127.0.0.1:${YQ_HQ_PORT}${CTX}/actuator/health/readiness" | grep -q '"status":"UP"' || exit 1

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS org.springframework.boot.loader.launch.JarLauncher"]
