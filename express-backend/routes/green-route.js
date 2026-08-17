const axios = require("axios");

module.exports = async function greenRoute(req, res, next) {
  const graphServiceUrl = process.env.PYTHON_GRAPH_SERVICE_URL || "http://localhost:8001";
  try {
    const response = await axios.get(`${graphServiceUrl}/green-route`, {
      params: { src: req.query.src, dst: req.query.dst, alpha: req.query.alpha },
      validateStatus: () => true,
    });
    return res.status(response.status).json(response.data);
  } catch (error) {
    const proxyError = new Error(`Python graph service request failed: ${error.message}`);
    proxyError.status = 502;
    return next(proxyError);
  }
};
