export type Purpose = string;
export interface IssueInput { email: string; purpose: Purpose; binding: string; idempotencyKey?: string; captchaToken?: string }
export interface Challenge { challengeId: string; expiresAt: string; retryAfter: number; delivery: 'accepted' | 'unconfirmed'; idempotencyKey: string }
export interface VerifyInput { challengeId: string; code: string; purpose: Purpose; binding: string }
export interface Verification { email: string; purpose: Purpose; verificationToken: string; expiresAt: string }
export interface ProofInput { verificationToken: string; purpose: Purpose }
export interface ConsumedProof { email: string; purpose: Purpose; verifiedAt: string }
export interface ClientOptions { baseUrl: string; apiKey: string; timeoutMs?: number; fetcher?: typeof fetch }
export interface RobustOtpClient {
  issue(input: IssueInput): Promise<Challenge>;
  verify(input: VerifyInput): Promise<Verification>;
  consume(input: ProofInput): Promise<ConsumedProof>;
}
export declare function createClient(options: ClientOptions): RobustOtpClient;
export declare function createBinding(): string;
export declare class RobustOtpError extends Error { code: string; status: number; details: Record<string, string | number>; }
