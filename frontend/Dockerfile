FROM nginx:1.27-alpine

RUN mkdir -p /etc/nginx/inkplot-tls-peers \
    && touch /etc/nginx/inkplot-tls-peers/edge.geo /etc/nginx/inkplot-tls-peers/edge.trust
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
