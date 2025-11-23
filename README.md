# Data Crispy

**Data Crispy** is a powerful, AI-driven chat application that allows you to connect to your data sources and gain insights through natural language conversations.

## Features

- **AI-Powered Chat:** Interact with your data using a conversational AI powered by Google's Generative AI models.
- **Data Connectors:** Seamlessly connect to your data sources with Fivetran integration.
- **Secure Authentication:** User authentication with NextAuth.js and Google OAuth.
- **Subscription Tiers:** Flexible subscription plans managed through Polar.
- **Type-Safe Backend:** A robust and type-safe API built with tRPC.

## Tech Stack

- **Framework:** [Next.js](https://nextjs.org/)
- **Language:** [TypeScript](https://www.typescriptlang.org/)
- **Database:** [PostgreSQL](https://www.postgresql.org/) with [Drizzle ORM](https://orm.drizzle.team/)
- **Authentication:** [NextAuth.js](https://next-auth.js.org/)
- **AI:** [Google Generative AI](https://ai.google.dev/) & [LangChain](https://www.langchain.com/)
- **Styling:** [Tailwind CSS](https://tailwindcss.com/)
- **Payments:** [Polar](https://polar.sh/)

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/en/) (v20.x or later)
- [pnpm](https://pnpm.io/)
- [Docker](https://www.docker.com/) (for local database setup)

### Installation

1.  **Clone the repository:**

    ```bash
    git clone https://github.com/BoraOzdinc/data-crispy.git
    cd data-crispy
    ```

2.  **Install dependencies:**

    ```bash
    pnpm install
    ```

3.  **Set up environment variables:**
    Create a `.env` file in the root of the project and add the necessary environment variables. You can use `.env.example` if one exists, or refer to `src/env.js` for the required variables.

    ```bash
    touch .env
    ```

    Fill in the required values in your `.env` file.

4.  **Start the local database:**
    Run the following script to start a PostgreSQL container for local development:

    ```bash
    ./start-database.sh
    ```

5.  **Run database migrations:**

    ```bash
    pnpm drizzle-kit push:pg
    ```

6.  **Run the development server:**
    ```bash
    pnpm dev
    ```

The application should now be running at [http://localhost:3000](http://localhost:3000).

## Environment Variables

A detailed list of all required environment variables is defined in `src/env.js`. Ensure all sensitive keys and secrets are stored securely in a `.env` file and are not hardcoded in the application. The `.env` file should be included in your `.gitignore`.

## Contributing

Contributions are welcome! Please open an issue or submit a pull request with your changes.

## License

This project is licensed under the MIT License.
