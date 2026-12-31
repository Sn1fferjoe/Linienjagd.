// Keep the original hostname and Origin together for the Worker's same-origin checks.
export default {
  fetch(request, env) {
    return env.APP.fetch(request)
  },
}
