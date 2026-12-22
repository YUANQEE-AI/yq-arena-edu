FROM eclipse-temurin:21-jre-alpine

RUN addgroup -S yqhq && adduser -S yqhq -G yqhq \
    && mkdir -p /app /opt/yq-hq-admin/logs \
    && chown -R yqhq:yqhq /app /opt/yq-hq-admin

WORKDIR /app
COPY --chown=yqhq:yqhq build/libs/yq-hq-admin-server.jar /app/yq-hq-admin-server.jar

USER yqhq
EXPOSE 18790

ENV JAVA_OPTS="-XX:+UseZGC -XX:MaxRAMPercentage=75.0 -Dfile.encoding=UTF-8" \
    YQ_HQ_HOST=0.0.0.0 \
    YQ_HQ_PORT=18790 \
    YQ_LOG_DIR=/opt/yq-hq-admin/logs

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${YQ_HQ_PORT}/master/actuator/health/readiness | grep -q '"status":"UP"' || exit 1

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /app/yq-hq-admin-server.jar"]
