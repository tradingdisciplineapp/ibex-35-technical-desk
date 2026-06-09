"use strict";

const { getScan, toCsv } = require("../../server.js");

exports.handler = async (event) => {
  try {
    const force = event.queryStringParameters && event.queryStringParameters.refresh === "1";
    const scan = await getScan(force);
    return {
      statusCode: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "cache-control": "public, max-age=900"
      },
      body: toCsv(scan)
    };
  } catch (error) {
    return {
      statusCode: 500,
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: error.message })
    };
  }
};
