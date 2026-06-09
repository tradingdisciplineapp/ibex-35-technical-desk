"use strict";

const { getScan } = require("../../server.js");

exports.handler = async (event) => {
  try {
    const force = event.queryStringParameters && event.queryStringParameters.refresh === "1";
    const payload = await getScan(force);
    return {
      statusCode: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "public, max-age=900"
      },
      body: JSON.stringify(payload)
    };
  } catch (error) {
    return {
      statusCode: 500,
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: error.message })
    };
  }
};
