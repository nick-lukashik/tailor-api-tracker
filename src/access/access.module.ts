import { Module } from '@nestjs/common'
import type { ConfigType } from '@nestjs/config'
import { AuthModule } from '@nick-lukashik/auth/nest'
import { accessConfig } from '../config/config.js'
import { MeController } from './me.controller.js'

/**
 * Who may use the service: the verifier of id-api's access tokens (global, for
 * `@SignedIn()` and `@TailorAccess()` on any module's routes) and GET /me.
 * The keys are fetched on the first token, so the open mode never asks for them.
 */
@Module({
    imports: [
        AuthModule.forRootAsync({
            inject: [
                accessConfig.KEY,
            ],
            useFactory: (access: ConfigType<typeof accessConfig>) => ({
                jwksUrl: access.jwksUrl,
                issuer: access.issuer,
                audience: access.audience,
            }),
        }),
    ],
    controllers: [
        MeController,
    ],
})
export class AccessModule {}
