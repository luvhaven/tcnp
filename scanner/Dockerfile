FROM node:22-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends clamav-daemon clamav-freshclam ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY clamd.conf freshclam.conf /etc/scanner/
COPY server.mjs start.sh /app/
RUN chmod -R a+rX /app /etc/scanner && chmod 755 /app/start.sh && chown -R clamav:clamav /var/lib/clamav
USER clamav
EXPOSE 8080
CMD ["/app/start.sh"]
