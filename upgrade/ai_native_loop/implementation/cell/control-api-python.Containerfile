# AI Native dev cell only (S12 P5, DX-319). Extends the control-api image of
# the same build with a Python interpreter, the AI Native worker package and
# the contract files the AI Native module resolves at runtime. The module
# resolves `<repo>/packages/contracts/...` from dist/ by relative depth, which
# lands on `/packages/contracts` in this image, so the repo layout is mirrored
# at `/`. FEATURE_AI_NATIVE_ANALYSIS_LOCAL_RUNNER then runs analysis / preview
# jobs inside this container (config.ts: "Dev / test cells only ... The
# container is the real sandbox"). Never used for dev / stable / production.
ARG CONTROL_API_IMAGE
FROM ${CONTROL_API_IMAGE}
USER root
RUN apk add --no-cache python3
# S12-P7 (DX-331): the artifact volume is seeded from this directory on first
# mount, so it must already belong to the runtime user (else every publish of
# the local runner fails EACCES and the attempt ends DISPATCH_FAILED).
RUN mkdir -p /var/lib/ai-native && chown node:node /var/lib/ai-native
COPY --chown=root:root packages/contracts /packages/contracts
COPY --chown=root:root apps/portal/backend/src/portal_api/ai_native /apps/portal/backend/src/portal_api/ai_native
# A3 closing 2: the preview loader's DEFINITION_FILE strategy reads research_child.py with ast and loads
# research_alpha_definition.py by path (stdlib only, loader_port.py); without them every preview of a
# multi-definition source fails PREVIEW_UPSTREAM_DRIFT. Plain files: the backend runtime stays absent.
COPY --chown=root:root apps/portal/backend/src/portal_api/workers/research_child.py /apps/portal/backend/src/portal_api/workers/research_child.py
COPY --chown=root:root apps/portal/backend/src/portal_api/services/research_alpha_definition.py /apps/portal/backend/src/portal_api/services/research_alpha_definition.py
USER node
ENV AI_NATIVE_ANALYSIS_WORKER_DIR=/apps/portal/backend/src/portal_api/ai_native \
    AI_NATIVE_ANALYSIS_PYTHON=python3
