import { Module } from '@nestjs/common';
import { AccountController, UserAccountsController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Module({
  controllers: [UserAccountsController, AccountController],
  providers: [UsersService],
})
export class UsersModule {}
