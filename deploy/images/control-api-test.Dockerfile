# Test-only runtime: the accepted AI Native preview suites execute the actual
# stdlib worker as well as the Node gateway. No application bytes are baked in.
FROM node:22.23.2-alpine3.24@sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32

RUN apk add --no-cache python3=3.14.10-r2
