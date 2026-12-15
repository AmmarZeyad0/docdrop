# HTTP & Web Fundamentals Notes

## HTTP (Hypertext Transfer Protocol)
* **Purpose:** Used for fetching resources such as HTML documents, images, and API data.
* **Stateless:** Every request works completely independently; the server does not retain session memory between individual requests.
* **Intermediaries:** Between the client and the server, there are numerous entities called **proxies**, which perform different operations and act as gateways or caches.

---

## HTTPS (Hypertext Transfer Protocol Secure)
* **Encryption:** Data sent over HTTPS is encrypted using **TLS** (*Transport Layer Security*), also historically known as **SSL** (*Secure Sockets Layer*).
* **Purpose:** Used by applications to communicate securely across a network, protecting data from interception or tampering.

---

## HTTP Methods
HTTP methods define the action to be performed on a given resource:

| Method | Description |
| :--- | :--- |
| **`GET`** | Retrieves data from the server. |
| **`POST`** | Submits new data to the server. |
| **`PUT`** | Updates or replaces data already on the server. |
| **`DELETE`** | Deletes data from the server. |

---

## HTTP Status Codes

### `1xx` — Informational
Request received; continuing process.

### `2xx` — Success
The request was successfully received, understood, and accepted:
* **`200 OK`:** The request succeeded.
* **`201 Created`:** The request succeeded and a new resource was created.
* **`202 Accepted`:** The request has been received, but processing is not yet complete.

### `3xx` — Redirection
Further action must be taken to complete the request:
* **`301 Moved Permanently`:** The resource has permanently moved to a new URL.
* **`304 Not Modified`:** The resource has not changed since the last request (use the cached version).

### `4xx` — Client Error
The request contains bad syntax or cannot be fulfilled by the server:
* **`400 Bad Request`:** The server cannot process the request due to a client error (e.g., malformed syntax).
* **`401 Unauthorized`:** Authentication is required and has failed or has not been provided.
* **`404 Not Found`:** The requested resource could not be found on the server.
* **`409 Conflict`:** The request conflicts with the current state of the server.
* **`413 Content Too Large`:** The request payload is larger than the server is willing or able to process.

### `5xx` — Server Error
The server failed to fulfill an apparently valid request:
* **`500 Internal Server Error`:** A generic error message when an unexpected condition was encountered on the server.
* **`503 Service Unavailable`:** The server is currently unable to handle the request (e.g., overloaded or down for maintenance).

---

## HTTP Request Line (Header Anatomy)
Consider the following example from an HTTP request:

```http
GET /tutorial/other/top-20-mysql-best-practices/ HTTP/1.1
```

* **`GET`**: The **HTTP method** specifying the action.
* **`/tutorial/other/top-20-mysql-best-practices/`**: The **URL path** (resource identifier) being requested.
* **`HTTP/1.1`**: The **protocol version** used (an older, widely supported version compared to HTTP/2 and HTTP/3).

---

## Proxy
* **Definition:** A middleman server that sits between your device and the internet, forwarding requests and returning responses on your behalf.
* **Use Cases:** Caching, load balancing, filtering, and acting as a gateway.
* **Security Note:** A basic proxy does **not** encrypt traffic by default unless configured to use secure protocols (like HTTPS/TLS).