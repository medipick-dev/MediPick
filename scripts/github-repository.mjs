// A repository keeps its ID when renamed; a fork or a reused old name has a different ID.
export const REPOSITORY_ID = '1465066975';

export function trustedRepository(env) {
    const name = env.GITHUB_REPOSITORY;
    if (
        env.GITHUB_REPOSITORY_ID !== REPOSITORY_ID ||
        typeof name !== 'string' ||
        !/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(name) ||
        ['.', '..'].includes(name.split('/')[1])
    ) {
        throw new Error('Unexpected repository');
    }
    return name;
}

export function isTrustedRepository(repository) {
    return String(repository?.id) === REPOSITORY_ID;
}
